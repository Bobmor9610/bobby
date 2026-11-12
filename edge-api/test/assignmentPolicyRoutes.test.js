import assert from 'node:assert/strict';
import {it} from 'node:test';
import {matchRoute} from '../src/routeMatcher.js';
import {createRouteHandlers} from '../src/routeHandlers.js';
it('matches and forwards policy preview/commit through the canonical router',async()=>{
 const env={};const calls=[];
 const handlers=createRouteHandlers({previewAssignmentPolicy:async(...args)=>(calls.push(['preview',...args]),'preview'),
 commitAssignmentPolicy:async(...args)=>(calls.push(['commit',...args]),'commit')});
 for(const [suffix,id] of [['preview','assignmentPolicyPreview'],['commit','assignmentPolicyCommit']]){
  const request=new Request(`https://example.test/api/operations/assignment-policy/${suffix}`,{method:'POST'});
  const matched=matchRoute(new URL(request.url).pathname,'POST');
  assert.equal(matched.id,id);assert.equal(await handlers[id]({request,env}),suffix);
 }
 assert.equal(calls.length,2);
});
it('routes the existing auto-assign action to policy only for the explicit rollout flag',async()=>{
 const calls=[];
 const handlers=createRouteHandlers({autoAssignServiceOrders:async()=>{calls.push('legacy');return 'legacy';},
 autoAssignAssignmentPolicy:async()=>{calls.push('policy');return 'policy';}});
 const request=new Request('https://example.test/api/operations/orders/auto-assign',{method:'POST'});
 const matched=matchRoute(new URL(request.url).pathname,'POST');assert.equal(matched.id,'ordersAutoAssign');
 for(const value of [undefined,'false',true,'true']) {
  assert.equal(await handlers[matched.id]({request,env:{ASSIGNMENT_POLICY_HTTP_ENABLED:value}}),value==='true'?'policy':'legacy');
 }
 assert.deepEqual(calls,['legacy','legacy','legacy','policy']);
});
it('forwards policy reads, saves, and run log reads through the canonical router',async()=>{
 const calls=[];
 const handlers=createRouteHandlers({
  readAssignmentPolicies:async(request,env,url)=>(calls.push(['read',url.searchParams.get('date')]),'read'),
  saveAssignmentPolicy:async()=>(calls.push(['save']),'save'),
  listAssignmentAutomationRuns:async()=>(calls.push(['runs']),'runs'),
 });
 for(const [method,path,id,expected] of [
  ['GET','/api/operations/assignment-policies?date=2026-11-01','assignmentPoliciesGet','read'],
  ['PUT','/api/operations/assignment-policies','assignmentPolicySave','save'],
  ['GET','/api/operations/assignment-runs','assignmentRunsList','runs'],
 ]){
  const request=new Request(`https://example.test${path}`,{method});const url=new URL(request.url);
  const matched=matchRoute(url.pathname,method);assert.equal(matched.id,id);
  assert.equal(await handlers[id]({request,url,env:{}}),expected);
 }
 assert.deepEqual(calls,[['read','2026-11-01'],['save'],['runs']]);
});
