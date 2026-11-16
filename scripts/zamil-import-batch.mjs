import {classifyZamilRowFailure} from './zamil-sync-policy.mjs';

// Commit source rows together with their cursor and counters. No order-table lock
// survives across rows, and a crashed/retried consumer resumes the saved cursor.
export function createZamilBatchProcessor({sql,normalizeOrder,upsertOrder,rowLimit,dryRun}) {
 return async function processClaimedChunk(job,chunk) {
  const summary={processed:0,inserted:0,updated:0,unchanged:0,skipped:0,failed:0};
  const claimedRows=Array.isArray(chunk.orders_json)?chunk.orders_json:[];
  const batch=claimedRows.slice(0,rowLimit);
  try {
   while(summary.processed<batch.length) {
    const kinds=await sql.begin(async tx=>{
     const [liveJob]=await tx`select * from import_jobs where id=${job.id} for update`;
     const [liveChunk]=await tx`select * from import_job_chunks where job_id=${chunk.job_id} and chunk_index=${chunk.chunk_index} for update`;
     if(!liveJob||!liveChunk||Number(liveChunk.attempt_count)!==Number(chunk.attempt_count))throw Object.assign(new Error('CHUNK_CLAIM_STALE'),{code:'CHUNK_CLAIM_STALE'});
     const currentRows=Array.isArray(liveChunk.orders_json)?liveChunk.orders_json:[];
     const taken=[],reviews=[];
     // Rows needing no write share one transaction and no table lock. A row that writes commits
     // alone, so the service_orders lock is released as soon as possible.
     for(let index=summary.processed;index<batch.length;index++) {
      const raw=batch[index],position=dryRun?index:taken.length;
      if(!currentRows.length||JSON.stringify(currentRows[position])!==JSON.stringify(raw))throw Object.assign(new Error('CHUNK_CLAIM_STALE'),{code:'CHUNK_CLAIM_STALE'});
      let result,review=null,order,noOp=false;
      if(!raw||typeof raw!=='object'||Array.isArray(raw)) review={reason:'SOURCE_ROW_INVALID'};
      else {
       // Capture metadata belongs to the durable job envelope, not provider data.
       const {__zamilCaptureId,...sourceRow}=raw;
       order=normalizeOrder(sourceRow);
       if(__zamilCaptureId)order.sourceCaptureId=String(__zamilCaptureId);
       try {
        noOp=!dryRun&&Boolean(await upsertOrder.isNoOp?.(tx,order));
        if(!noOp&&taken.length)break;
        if(!noOp)result=await tx.savepoint(rowTx=>upsertOrder(rowTx,order,dryRun));
       }
       catch(error){const failure=classifyZamilRowFailure(error);if(failure.retryable)throw error;if(taken.length)break;review={soId:order.soId,woId:order.woId,reason:failure.code};}
      }
      if(review&&taken.length)break;
      const kind=noOp?'unchanged':review?'failed':({inserted:'inserted',would_insert:'inserted',updated:'updated',would_update:'updated',unchanged:'unchanged'}[result?.action]||'skipped');
      if(result?.reason==='stale_capture')reviews.push({soId:order.soId,woId:order.woId,reason:'SOURCE_CAPTURE_STALE',captureId:order.sourceCaptureId});
      taken.push(kind);if(review)reviews.push(review);
      if(!noOp)break;
     }
     if(!dryRun) {
      const count=kinds=>taken.filter(kind=>kinds.includes(kind)).length;
      const remaining=currentRows.slice(taken.length),processed=Number(liveJob.processed_rows||0)+taken.length,completed=processed>=Number(liveJob.total_rows||0);
      await tx`update import_job_chunks set orders_json=${sql.json(remaining)},row_count=${remaining.length},processed_at=${remaining.length?null:sql`now()`},processing_at=${remaining.length?sql`now()`:null},last_error='' where job_id=${chunk.job_id} and chunk_index=${chunk.chunk_index}`;
      const allReviews=[...(Array.isArray(liveJob.skipped_orders_json)?liveJob.skipped_orders_json:[]),...reviews];
      await tx`update import_jobs set status=${completed?'completed':'processing'},processed_rows=${processed},
       imported_count=coalesce(imported_count,0)+${count(['inserted','updated','unchanged'])},
       created_count=coalesce(created_count,0)+${count(['inserted'])},updated_count=coalesce(updated_count,0)+${count(['updated'])},
       unchanged_count=coalesce(unchanged_count,0)+${count(['unchanged'])},skipped_count=coalesce(skipped_count,0)+${count(['skipped','failed'])},
       skipped_orders_json=${sql.json(allReviews)},completed_at=${completed?sql`now()`:null},last_error='',updated_at=now() where id=${job.id}`;
     }
     return taken;
    });
    for(const kind of kinds){summary.processed++;summary[kind]++;}
   }
   // Only this lease may release the chunk. A dry run deliberately keeps its cursor.
   await sql`update import_job_chunks set processing_at=null,processed_at=case when coalesce(row_count,0)=0 then now() else processed_at end,last_error='' where job_id=${chunk.job_id} and chunk_index=${chunk.chunk_index} and attempt_count=${chunk.attempt_count}`;
   if(!dryRun)await sql`update order_source_connections set status='ready',last_sync_at=now(),last_sync_message=${`عولجت ${summary.processed} صفوف من زامل. تحتاج مراجعة: ${summary.failed}.`},updated_at=now() where source_id='zamil'`;
   return summary;
  } catch(error) {
   if(error?.code==='CHUNK_CLAIM_STALE')return {...summary,staleClaim:true};
   const message=classifyZamilRowFailure(error).code;
   const released=await sql`update import_job_chunks set processing_at=null,last_error=${message} where job_id=${chunk.job_id} and chunk_index=${chunk.chunk_index} and attempt_count=${chunk.attempt_count} returning job_id`;
   if(!released.length)return {...summary,staleClaim:true};
   await sql`update import_jobs set last_error=${message},updated_at=now() where id=${job.id} and status in ('pending','processing')`;
   await sql`update order_source_connections set status='error',last_sync_message=${message},updated_at=now() where source_id='zamil'`;
   throw error;
  }
 };
}
