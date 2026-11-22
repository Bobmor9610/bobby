import assert from 'node:assert/strict';
import {afterEach,it} from 'node:test';
import {getOrderControlCapabilities} from '../src/services/orderControlPolicy.js';
import {normalizeOrderControlPayload} from '../src/services/orderControlService.js';
import {createSupabaseDatabaseAdapter} from '../src/db/supabaseAdapter.js';

const originalFetch=globalThis.fetch;
afterEach(()=>{globalThis.fetch=originalFetch;});
it('offers archive only for a terminal order and restore only for an in-place archive',()=>{
 const capabilities=order=>getOrderControlCapabilities({isSystemOwner:true,order});
 assert.ok(capabilities({status:'completed'}).includes('order.archive'));
 assert.ok(capabilities({status:'cancelled'}).includes('order.archive'));
 assert.ok(!capabilities({status:'scheduled'}).includes('order.archive'));
 assert.deepEqual(capabilities({status:'completed',archived_at:'2026-11-14T10:00:00Z'}),['order.restore']);
 assert.deepEqual(getOrderControlCapabilities({isSystemOwner:false,order:{status:'completed',archived_at:'2026-11-14T10:00:00Z'}}),[]);
 // A legacy moved archive is a separate, unsupported lifecycle.
 assert.deepEqual(getOrderControlCapabilities({isSystemOwner:true,archived:true,order:{status:'completed'}}),[]);
});
it('accepts empty archive commands but rejects attempts to smuggle data',()=>{
 for(const action of ['order.archive','order.restore']){
  assert.deepEqual(normalizeOrderControlPayload(action,{}),{});
  assert.throws(()=>normalizeOrderControlPayload(action,{status:'pending'}),e=>e.code==='ORDER_CONTROL_PAYLOAD_INVALID');
 }
});
it('filters operational list rows and their exact total in persistence, while identity lookups retain archives',async()=>{
 const calls=[];
 globalThis.fetch=async (url)=>{calls.push(new URL(url));return Response.json([],{headers:{'content-range':'0-0/0'}});};
 const adapter=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'sb_secret_test'});
 await adapter.operations.listServiceOrderRowsForApi({filters:{},sort:{by:'id',direction:'desc'},user:{role:'admin'},pagination:{pageSize:20,offset:0}});
 assert.equal(calls.find(x=>x.pathname.endsWith('/service_orders')).searchParams.get('archived_at'),'is.null');
 calls.length=0;
 await adapter.operations.listServiceOrderRowsForApi({filters:{archive:'only'},sort:{by:'id',direction:'desc'},user:{role:'admin'},pagination:{pageSize:20,offset:0}});
 assert.equal(calls.find(x=>x.pathname.endsWith('/service_orders')).searchParams.get('archived_at'),'not.is.null');
 calls.length=0;await adapter.serviceOrders.findByReference({reference:'990000005001',matchBy:'woId'});
 assert.ok(calls.filter(x=>x.pathname.endsWith('/service_orders')).every(x=>!x.searchParams.has('archived_at')));
});
