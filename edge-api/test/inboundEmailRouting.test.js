import assert from 'node:assert/strict';
import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
if (!process.env.RENTIT_EMAIL_RUNTIME_CHILD) {
  test('inbound email rejects an unusable route and preserves valid forwarding', () => {
    const loader=`export async function resolve(s,c,n){if(s==='cloudflare:email'||s==='cloudflare:workers')return{shortCircuit:true,url:'data:text/javascript,export class EmailMessage { constructor(from,to,raw){Object.assign(this,{from,to,raw});} };export class DurableObject{}'};return n(s,c)}`;
    const env={...process.env,RENTIT_EMAIL_RUNTIME_CHILD:'1'};delete env.NODE_TEST_CONTEXT;
    const child=spawnSync(process.execPath,['--experimental-loader','data:text/javascript,'+encodeURIComponent(loader),'--test',fileURLToPath(import.meta.url)],{env,encoding:'utf8',timeout:30000});
    assert.ifError(child.error);assert.equal(child.status,0,child.stdout+child.stderr);assert.match(child.stdout,/tests 5/);
  });
} else {
  const {default:worker}=await import('../src/index.js');
  const run=async(env={},to='info@trkeebpro.app',failForward=false)=>{const events=[],pending=[];const message={to,from:'synthetic@example.invalid',headers:new Headers({subject:'Synthetic only'}),setReject:r=>events.push({reject:r}),forward:async address=>{events.push({forward:address});if(failForward)throw Error('synthetic forward failure');}};await worker.email(message,env,{waitUntil:p=>pending.push(p)});await Promise.all(pending);return events;};
  test('no route rejects rather than silently accepting',async()=>assert.ok((await run())[0].reject));
  test('alert-only configuration without SEND_EMAIL rejects rather than dropping mail',async()=>assert.ok((await run({INBOUND_EMAIL_ALERT_TO:'alert@example.invalid'}))[0]?.reject));
  test('unknown inbox is rejected before forwarding',async()=>assert.ok((await run({INBOUND_EMAIL_FORWARD_TO:'sink@example.invalid'},'unknown@trkeebpro.app'))[0].reject));
  test('verified-target forwarding is awaited and case-insensitive duplicates removed',async()=>assert.deepEqual(await run({INBOUND_EMAIL_FORWARD_TO:'sink@example.invalid,SINK@example.invalid'}),[{forward:'sink@example.invalid'}]));
  test('forward failure propagates rather than reporting success',async()=>await assert.rejects(run({INBOUND_EMAIL_FORWARD_TO:'sink@example.invalid'},undefined,true),/synthetic forward failure/));
}
