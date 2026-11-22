// Bench only, against a local Production-equivalent copy behind scripts/latency-proxy.mjs.
// Local bench: unchanged captured pass through the real batch processor (old vs new impl).
// Usage: node bench.mjs <implDir> <port> load|measure <count>
import path from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
const [implDir, port, phase, countArg] = process.argv.slice(2);
const count = Number(countArg);
const imp = (f) => import(pathToFileURL(path.join(implDir, f)).href);
const { createZamilOrderWriter } = await imp("scripts/zamil-import-persistence.mjs");
const { createZamilBatchProcessor } = await imp("scripts/zamil-import-batch.mjs");
const { mapZamilHistory } = await imp("edge-api/src/sync/sources/zamil/zamilHistory.js");
const sql = postgres({ host: "127.0.0.1", port: Number(port), username: "postgres", password: process.env.BENCH_PG_PASSWORD, database: "postgres", max: 3, onnotice: () => {} });
const order = (i) => ({customerName:'Synthetic customer',requestNumber:String(9902000000+i),externalOrderId:String(9903000000+i),externalWorkOrderId:String(9902000000+i),phone:'0500000000',secondaryPhone:'',whatsappPhone:'0500000000',district:'District',city:'Dammam',address:'Synthetic',addressText:'Synthetic',landmark:'',mapLink:'',acType:'split',workType:'Installation',acCount:1,status:'scheduled',priority:'normal',deliveryType:'none',preferredDate:'2026-12-20',preferredTime:'09:00',scheduledDate:'2026-12-20',scheduledTime:'09:00',source:'zamil',notes:'Synthetic note',providerId:'zamil',importSource:'zamil',zamilStatus:'Scheduled',serviceItems:[{type:'split',name:'AC',quantity:1}],zamilHistory:mapZamilHistory({id:9902000000+i,statuses:[{id:'e1',status:'scheduled',createdAt:'2026-11-20T01:00:00Z'}],chatMessages:[]})});
const rows = Array.from({ length: count }, (_, i) => order(i));
const writer = createZamilOrderWriter(sql);
const batch = createZamilBatchProcessor({ sql, normalizeOrder: (x) => x, upsertOrder: writer, rowLimit: 25, dryRun: false });
const [{ id: cap }] = await sql`select public.begin_zamil_capture(3600) as id`;
await sql`select public.seal_zamil_capture(${cap},${sql.json(rows)})`;
const jobId = `bench-${phase}-${Date.now()}`;
const raw = rows.map((r) => ({ ...r, __zamilCaptureId: String(cap) }));
await sql`insert into import_jobs(id,file_name,status,total_rows,created_at,updated_at) values(${jobId},${'bench-' + jobId},'processing',${raw.length},now(),now())`;
for (let c = 0; c * 100 < raw.length; c += 1) {
  const part = raw.slice(c * 100, c * 100 + 100);
  await sql`insert into import_job_chunks(job_id,chunk_index,row_count,orders_json) values(${jobId},${c},${part.length},${sql.json(part)})`;
}
const t0 = Date.now(); const totals = { processed: 0, inserted: 0, updated: 0, unchanged: 0, skipped: 0, failed: 0 };
for (let c = 0; c * 100 < raw.length; c += 1) {
  for (let guard = 0; guard < 20; guard += 1) {
    const [chunk] = await sql`select * from import_job_chunks where job_id=${jobId} and chunk_index=${c}`;
    if (!chunk.row_count) break;
    await sql`update import_job_chunks set attempt_count=coalesce(attempt_count,0)+1, processing_at=now() where job_id=${jobId} and chunk_index=${c}`;
    const [claimed] = await sql`select * from import_job_chunks where job_id=${jobId} and chunk_index=${c}`;
    const s = await batch({ id: jobId }, claimed);
    for (const k of Object.keys(totals)) totals[k] += s[k] || 0;
  }
}
const secs = (Date.now() - t0) / 1000;
console.log(JSON.stringify({ impl: path.basename(implDir), phase, count, seconds: Number(secs.toFixed(1)), rowsPerMinute: Math.round(count / secs * 60), totals }));
await sql.end({ timeout: 5 });
