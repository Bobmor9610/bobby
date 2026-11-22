import assert from 'node:assert/strict';
import { afterEach, it } from 'node:test';
import { createSupabaseDatabaseAdapter } from '../src/db/supabaseAdapter.js';
const original=globalThis.fetch;
afterEach(()=>{globalThis.fetch=original;});
it('persists preview and commits only by server-owned preview ID and replay key',async()=>{
 const calls=[];
 globalThis.fetch=async(url,init)=>{calls.push({path:new URL(url).pathname,body:JSON.parse(init.body)});return Response.json({outcome:'ok'});};
 const db=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-only'});
 await db.assignmentPolicies.createPreview({actorUserId:1,expectedPolicyVersion:4,assignments:[{orderId:10,managerId:2,policyKey:'dammam',expectedOrderVersion:3}]});
 await db.assignmentPolicies.commitPreview({actorUserId:1,previewId:'00000000-0000-4000-8000-000000000001',idempotencyKey:'run-1'});
 assert.equal(calls[0].path,'/rest/v1/rpc/create_assignment_policy_preview');
 assert.deepEqual(calls[1].body,{p_actor_user_id:1,p_preview_id:'00000000-0000-4000-8000-000000000001',p_idempotency_key:'run-1'});
});
it('reads canonical manager facts and cursor-scoped candidates using named RPCs',async()=>{
 const calls=[];
 globalThis.fetch=async(url,init)=>{calls.push({path:new URL(url).pathname,body:JSON.parse(init.body)});return Response.json([]);};
 const db=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-only'});
 assert.deepEqual(await db.assignmentPolicies.readManagerFacts(),[]);
 assert.deepEqual(await db.assignmentPolicies.listCandidates({dateFrom:'2026-10-31',dateTo:'2026-11-01',afterOrderId:500,cityCode:'dammam'}),{results:[]});
 assert.deepEqual(calls[1],{path:'/rest/v1/rpc/list_assignment_policy_candidates',body:{p_date_from:'2026-10-31',p_date_to:'2026-11-01',p_after_order_id:500,p_city_code:'dammam'}});
});
it('does not disguise a malformed candidate response as an empty completed page',async()=>{
 globalThis.fetch=async()=>Response.json({message:'incomplete snapshot'});
 const db=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-only'});
 await assert.rejects(db.assignmentPolicies.listCandidates({dateFrom:'2026-10-31',dateTo:'2026-10-31'}),/snapshot is invalid/);
});
it('uses the versioned administrator guard command without coercing a disable into enable',async()=>{
 let captured;
 globalThis.fetch=async(url,init)=>{captured={path:new URL(url).pathname,body:JSON.parse(init.body)};return Response.json({outcome:'saved'});};
 const db=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-only'});
 await db.assignmentPolicies.setWriteGuard({actorUserId:7,expectedVersion:2,enabled:false,reason:'staging-only test'});
 assert.deepEqual(captured,{path:'/rest/v1/rpc/set_assignment_write_guard',body:{p_actor_user_id:7,p_expected_version:2,p_enabled:false,p_reason:'staging-only test'}});
});
it('binds scheduler previews to database-owned delegation without accepting a caller actor',async()=>{
 const calls=[];
 globalThis.fetch=async(url,init)=>{calls.push({path:new URL(url).pathname,body:JSON.parse(init.body)});return Response.json({outcome:'ok'});};
 const db=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-only'});
 await db.assignmentPolicies.readAutomationIdentity();
 await db.assignmentPolicies.setAutomationIdentity({actorUserId:7,expectedVersion:0,userId:11,enabled:true,expiresAt:'2026-11-01T00:00:00Z',reason:'explicit delegation'});
 await db.assignmentPolicies.createAutomationPreview({expectedIdentityVersion:1,expectedPolicyVersion:4,assignments:[],actorUserId:99});
 await db.assignmentPolicies.commitAutomationPreview({previewId:'00000000-0000-4000-8000-000000000001',idempotencyKey:'automation-1',actorUserId:99});
 assert.deepEqual(calls[0],{path:'/rest/v1/rpc/read_assignment_automation_identity',body:{}});
 assert.deepEqual(calls[1].body,{p_actor_user_id:7,p_expected_version:0,p_user_id:11,p_enabled:true,p_expires_at:'2026-11-01T00:00:00Z',p_reason:'explicit delegation'});
 assert.deepEqual(calls[2].body,{p_expected_identity_version:1,p_expected_policy_version:4,p_assignments:[]});
 assert.deepEqual(calls[3].body,{p_preview_id:'00000000-0000-4000-8000-000000000001',p_idempotency_key:'automation-1'});
});
it('uses the exact durable scheduler RPC contracts and drops caller actor/scope injection',async()=>{
 const calls=[];
 globalThis.fetch=async(url,init)=>{calls.push({path:new URL(url).pathname,body:JSON.parse(init.body)});return Response.json({outcome:'ok'});};
 const db=createSupabaseDatabaseAdapter({SUPABASE_URL:'https://example.supabase.co',SUPABASE_SECRET_KEY:'test-only'});
 const injected={actorUserId:99,scope:{dateFrom:'injected'},previewId:'injected'};
 await db.assignmentPolicies.claimAutomationRun({trigger:'interval',...injected});
 await db.assignmentPolicies.prepareAutomationRunPage({runId:'run',leaseToken:'lease',expectedPolicyVersion:4,candidateIds:[1],assignments:[],decisions:[],hasMore:false,...injected});
 await db.assignmentPolicies.commitAutomationRunPage({runId:'run',leaseToken:'lease',pageId:'page',...injected});
 await db.assignmentPolicies.releaseAutomationRun({runId:'run',leaseToken:'lease',reason:'RETRY',...injected});
 assert.deepEqual(calls,[
  {path:'/rest/v1/rpc/claim_assignment_automation_run',body:{p_trigger:'interval'}},
  {path:'/rest/v1/rpc/prepare_assignment_automation_run_page',body:{p_run_id:'run',p_lease_token:'lease',p_expected_policy_version:4,p_candidate_ids:[1],p_assignments:[],p_decisions:[],p_has_more:false}},
  {path:'/rest/v1/rpc/commit_assignment_automation_run_page',body:{p_run_id:'run',p_lease_token:'lease',p_page_id:'page'}},
  {path:'/rest/v1/rpc/release_assignment_automation_run',body:{p_run_id:'run',p_lease_token:'lease',p_reason:'RETRY'}},
 ]);
});
