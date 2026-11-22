import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {createZamilBatchProcessor} from './zamil-import-batch.mjs';

// Called by the isolated real-Postgres fixture after the ordering, captured-API and identity
// lease migrations. Proves captured rows that need no write take the batched, lock-free path
// and still advance their capture watermark, while every other case keeps the locked path.
export async function testZamilFastUnchanged({sql, order, writer}) {
  await sql.unsafe(await readFile(new URL('../supabase/migrations/20261122120000_zamil_capture_unchanged_fast_claim.sql', import.meta.url), 'utf8'));
  const checks = [];
  const ok = name => checks.push(name);
  const begin = async () => (await sql`select public.begin_zamil_capture(600) as id`)[0].id;
  const capture = async rows => {const id = await begin(); await sql`select public.seal_zamil_capture(${id},${sql.json(rows)})`; return id;};
  let fastClaims = 0;
  const counted = Object.assign((...args) => writer(...args), writer, {
    claimUnchangedCaptured: async (...args) => {fastClaims += 1; return writer.claimUnchangedCaptured(...args);},
  });
  const batch = createZamilBatchProcessor({sql, normalizeOrder: x => x, upsertOrder: counted, rowLimit: 25, dryRun: false});
  let jobSeq = 0;
  const runChunk = async (captureId, rows) => {
    const id = `fast-${++jobSeq}`;
    const raw = rows.map(row => ({...row, __zamilCaptureId: String(captureId)}));
    await sql`insert into import_jobs(id,total_rows,status) values(${id},${raw.length},'processing')`;
    await sql`insert into import_job_chunks(job_id,chunk_index,row_count,orders_json) values(${id},0,${raw.length},${sql.json(raw)})`;
    const [chunk] = await sql`select * from import_job_chunks where job_id=${id}`;
    let total = {processed: 0, inserted: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0};
    for (let guard = 0; guard < 10; guard += 1) {
      const [live] = await sql`select * from import_job_chunks where job_id=${id}`;
      if (!live.row_count) break;
      const s = await batch({id}, {...chunk, ...live});
      for (const k of Object.keys(total)) total[k] += s[k] || 0;
    }
    const [job] = await sql`select * from import_jobs where id=${id}`;
    return {summary: total, job};
  };
  const watermark = async wo => (await sql`select capture_id from zamil_source_watermarks where identity_key=${'WO:' + wo}`)[0]?.capture_id;
  const rows = Array.from({length: 30}, (_, i) => ({...order(700 + i), scheduledDate: '2026-12-15', preferredDate: '2026-12-15'}));

  // First observation inserts through the ordinary locked path.
  const first = await capture(rows);
  const inserted = await runChunk(first, rows);
  assert.equal(inserted.summary.inserted, 30, JSON.stringify(inserted.summary));
  assert.equal(fastClaims, 0); ok('first-observation-uses-write-path');

  // An identical later observation: all unchanged, watermark advanced, and no service_orders
  // lock needed. A session holding SHARE on service_orders would make the locked path fail.
  const before = await sql`select id, xmin::text v from service_orders where external_work_order_id like '7%' order by id`;
  const holder = await sql.reserve();
  await holder`begin`;
  await holder`lock table service_orders in share mode`;
  const second = await capture(rows);
  let same;
  try {
    same = await runChunk(second, rows);
  } finally {
    await holder`rollback`;
    holder.release();
  }
  assert.equal(same.summary.unchanged, 30, JSON.stringify(same.summary));
  assert.equal(same.summary.processed, 30);
  assert.equal(same.job.status, 'completed');
  assert.equal(same.job.unchanged_count, 30);
  assert.equal(fastClaims, 30); ok('identical-observation-batched');
  for (const r of rows) assert.equal(String(await watermark(r.externalWorkOrderId)), String(second));
  ok('watermarks-advanced');
  assert.deepEqual(await sql`select id, xmin::text v from service_orders where external_work_order_id like '7%' order by id`, before);
  ok('no-order-row-written'); ok('no-table-lock');

  // Mixed chunk: one changed row in the middle goes through the locked path; the rest stay fast.
  const mixed = rows.map((r, i) => i === 10 ? {...r, scheduledDate: '2026-12-16', preferredDate: '2026-12-16'} : r);
  const third = await capture(mixed);
  fastClaims = 0;
  const mixedRun = await runChunk(third, mixed);
  assert.equal(mixedRun.summary.updated, 1, JSON.stringify(mixedRun.summary));
  assert.equal(mixedRun.summary.unchanged, 29);
  assert.equal(fastClaims, 29);
  assert.equal((await sql`select scheduled_date from service_orders where external_work_order_id=${rows[10].externalWorkOrderId}`)[0].scheduled_date.toISOString().slice(0, 10), '2026-12-16');
  ok('mixed-chunk-keeps-write-path-for-changed-row');

  // A row that moves between the unlocked read and the claim: the claim is undone.
  const probe = mixed[3];
  const fourth = await capture([probe]);
  const stamped = {...probe, sourceCaptureId: String(fourth)};
  const decision = await sql.begin(async tx => {
    const candidate = await writer.findUnchangedCaptured(tx, stamped);
    assert.ok(candidate);
    await sql`update service_orders set technician_id=77 where id=${candidate.id}`;
    return writer.claimUnchangedCaptured(tx, stamped, candidate);
  });
  assert.equal(decision, 'changed');
  assert.equal(String(await watermark(probe.externalWorkOrderId)), String(third));
  ok('moved-row-claim-undone');
  const retried = await runChunk(fourth, [probe]);
  assert.equal(retried.summary.unchanged, 1, JSON.stringify(retried.summary));
  assert.equal(String(await watermark(probe.externalWorkOrderId)), String(fourth));
  ok('moved-row-retried');

  // An older observation after a newer one: skipped for review as SOURCE_CAPTURE_STALE.
  const older = await capture([mixed[5]]);
  const newer = await capture([mixed[5]]);
  await runChunk(newer, [mixed[5]]);
  const staleRun = await runChunk(older, [mixed[5]]);
  assert.equal(staleRun.summary.skipped, 1, JSON.stringify(staleRun.summary));
  assert.equal(staleRun.job.skipped_orders_json.at(-1).reason, 'SOURCE_CAPTURE_STALE');
  ok('stale-observation-reviewed');

  // A payload that does not match its sealed capture never passes the fast path.
  const tamperedId = await capture([mixed[6]]);
  await assert.rejects(sql.begin(async tx => {
    const t = {...mixed[6], notes: 'tampered', sourceCaptureId: String(tamperedId)};
    const candidate = await writer.findUnchangedCaptured(tx, {...mixed[6], sourceCaptureId: String(tamperedId)});
    return writer.claimUnchangedCaptured(tx, t, candidate);
  }), /ZAMIL_CAPTURE_PAYLOAD_MISMATCH/);
  ok('payload-mismatch-rejected');

  const [grants] = await sql`select has_function_privilege('anon','public.claim_zamil_capture_if_unchanged(bigint,jsonb,bigint,text)','execute') as anon,
    has_function_privilege('authenticated','public.claim_zamil_capture_if_unchanged(bigint,jsonb,bigint,text)','execute') as authenticated,
    has_function_privilege('service_role','public.claim_zamil_capture_if_unchanged(bigint,jsonb,bigint,text)','execute') as backend`;
  assert.deepEqual(grants, {anon: false, authenticated: false, backend: true});
  ok('backend-only');
  return {ok: true, checks};
}
