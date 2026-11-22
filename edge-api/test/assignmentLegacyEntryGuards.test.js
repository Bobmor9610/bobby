import assert from 'node:assert/strict';
import {it} from 'node:test';
import {readFileSync} from 'node:fs';

// Loads the private legacy entry from source, as the other policy integration tests do.
const source=readFileSync(new URL('../src/services/applicationService.js',import.meta.url),'utf8');
function load(name,next,deps={}) {
 const start=source.indexOf(`async function ${name}(`);
 const end=source.indexOf(next,start+1);
 assert(start>=0 && end>start);
 return Function(...Object.keys(deps),`return (${source.slice(start,end).trim()});`)(...Object.values(deps));
}
const untouched=()=>{throw new Error('legacy Excel re-match must not read or write in policy mode');};

it('rejects the legacy Excel re-match in policy mode before reading any order or technician',async()=>{
 const rematch=load('rematchExcelTechnicianCodes','\nfunction buildMappedTechnicianExcelCodeLookup',{
  requireRoles:async()=>({role:'operations_manager',sub:'7'}),
  json:(body,status)=>({body,status}),
  readJson:untouched,readTechnicians:untouched,getDatabase:untouched,
  buildMappedTechnicianExcelCodeLookup:untouched,getRiyadhTodayString:untouched,shiftRiyadhDateString:untouched,
 });
 const response=await rematch(new Request('https://x.test',{method:'POST'}),{ASSIGNMENT_POLICY_HTTP_ENABLED:'true'});
 assert.equal(response.status,409);
 assert.equal(response.body.code,'ASSIGNMENT_POLICY_EXCEL_OPTION_REQUIRED');
});

it('keeps the legacy Excel re-match available as the rollback path while the flag is off',async()=>{
 let reachedLegacy=false;
 const rematch=load('rematchExcelTechnicianCodes','\nfunction buildMappedTechnicianExcelCodeLookup',{
  requireRoles:async()=>({role:'operations_manager',sub:'7'}),
  json:(body,status)=>({body,status}),
  readJson:async()=>{reachedLegacy=true;throw new Error('stop after the guard');},
 });
 await assert.rejects(rematch(new Request('https://x.test',{method:'POST'}),{ASSIGNMENT_POLICY_HTTP_ENABLED:'false'}),/stop after the guard/);
 assert.equal(reachedLegacy,true);
});
