import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {captureOrderExpectation} from '../edge-api/src/services/zamilCaptureService.js';

// Called by the isolated real-Postgres fixture after the capture chain. Compares the Production
// closure-read function (20261114105713) with 20261123100812 while another session holds an
// in-flight write lock on service_orders, as the import runner does during a sync.
export async function testZamilClosureLock(sql) {
  const migration = name => readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8');
  const checks = [];
  const ok = name => checks.push(name);
  const begin = async () => (await sql`select public.begin_zamil_capture(300) as id`)[0].id;
  const get = async () => (await sql`select to_jsonb(s) as row from service_orders s where external_work_order_id='900400'`)[0].row;
  const read = (row, date) => ({kind: 'closure_read', orderId: row.id, externalWorkOrderId: row.external_work_order_id,
    externalOrderId: row.external_order_id, patch: {scheduled_date: date, preferred_date: date, audit_log_json: [{type: 'closure_lock_test'}]},
    expected: captureOrderExpectation(row), record: {id: row.external_work_order_id, installationDate: date}});
  const apply = async (id, payload) => (await sql`select public.apply_zamil_captured_write(${id},${sql.json(payload)}) as result`)[0].result;
  // Another session's open write: ROW EXCLUSIVE conflicts with SHARE ROW EXCLUSIVE.
  const holdWrite = async () => { const s = await sql.reserve(); await s`begin`; await s`lock table service_orders in row exclusive mode`; return async () => { await s`rollback`; s.release(); }; };
  const timed = async fn => { const t = Date.now(); try { return {value: await fn(), ms: Date.now() - t}; } catch (error) { return {error, ms: Date.now() - t}; } };

  await sql`update service_orders set zamil_close_requested_at=null, zamil_closure_status='idle' where external_work_order_id='900400'`;

  // Production version: even an unchanged closure read waits for the table lock and fails after 3 s.
  // Only apply_zamil_captured_write from the Production migration (its archive functions need tables
  // this fixture does not create).
  const prodSql = await migration('20261114105713_zamil_captured_write_bounded_lock.sql');
  const start = prodSql.indexOf('create or replace function public.apply_zamil_captured_write');
  await sql.unsafe(prodSql.slice(start, prodSql.indexOf('\n$$;', start) + 4));
  let release = await holdWrite();
  const unchangedRow = await get();
  const before = await timed(async () => apply(await begin(), read(unchangedRow, unchangedRow.scheduled_date)));
  await release();
  assert.ok(before.error, 'expected the Production version to fail under a concurrent write');
  assert.equal(before.error.code, '55P03');
  assert.ok(before.ms >= 2500, `waited ${before.ms} ms`);
  ok('production-version-fails-after-3s');
  await sql`select public.abort_zamil_capture(id) from zamil_capture_cycles where state='capturing'`;

  // Fixed version: the unchanged read takes no table lock and answers at once.
  await sql.unsafe(await migration('20261123100812_narrow_zamil_closure_capture_lock.sql'));
  release = await holdWrite();
  const row = await get();
  const fixed = await timed(async () => apply(await begin(), read(row, row.scheduled_date)));
  await release();
  assert.ifError(fixed.error);
  assert.equal(fixed.value.action, 'unchanged');
  assert.ok(fixed.ms < 1500, `took ${fixed.ms} ms`);
  ok('unchanged-read-no-table-lock');

  // A read that really writes still takes the bounded table lock before its UPDATE.
  release = await holdWrite();
  const moveRow = await get();
  const blocked = await timed(async () => apply(await begin(), read(moveRow, '2027-01-05')));
  await release();
  assert.equal(blocked.error?.code, '55P03');
  ok('changing-read-keeps-bounded-lock');
  await sql`select public.abort_zamil_capture(id) from zamil_capture_cycles where state='capturing'`;
  const freeRow = await get();
  const moved = await apply(await begin(), read(freeRow, '2027-01-05'));
  assert.equal(moved.action, 'updated');
  assert.equal((await get()).scheduled_date, '2027-01-05');
  ok('changing-read-updates-when-free');

  const [grants] = await sql`select has_function_privilege('anon','public.apply_zamil_captured_write(bigint,jsonb)','execute') as anon,
    has_function_privilege('authenticated','public.apply_zamil_captured_write(bigint,jsonb)','execute') as authenticated`;
  assert.deepEqual(grants, {anon: false, authenticated: false});
  ok('backend-only');
  return {ok: true, checks};
}
