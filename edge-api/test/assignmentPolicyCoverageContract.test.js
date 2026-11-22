import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {it} from 'node:test';
it('preserves the exact legacy coverage groups when translating their city keys to canonical codes',async()=>{
 const [source,migration]=await Promise.all([
  readFile(new URL('../src/services/applicationService.js',import.meta.url),'utf8'),
  readFile(new URL('../../supabase/migrations/20261031005844_assignment_policy_manager_facts.sql',import.meta.url),'utf8'),
 ]);
 const block=source.split('const TECHNICIAN_COVERAGE_REGION_MEMBERS = {')[1].split('\n};')[0];
 const bridge={hofuf:'ahsa',bqaiq:'abqaiq',al_kharj:'kharj',al_ula:'ula',unaizah:'unayzah',al_baha:'baha'};
 const expected=[];
 for(const [,region,content] of block.matchAll(/(east|west|south|central): \[(.*?)\]/g)){
  for(const [,city] of content.matchAll(/"([^"]+)"/g))expected.push(`${region}:${bridge[city]||city}`);
 }
 const actual=[...migration.matchAll(/\('(east|west|south|central)','([^']+)'\)/g)].map(([,region,city])=>`${region}:${city}`);
 assert.equal(expected.length,35);assert.deepEqual(actual.sort(),expected.sort());
});
