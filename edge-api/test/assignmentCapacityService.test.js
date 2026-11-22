import assert from 'node:assert/strict';
import { it } from 'node:test';
import { readAssignmentCapacity, projectAssignmentCapacity } from '../src/services/assignmentCapacityService.js';
const params = { managerId: 1, taskDate: '2026-10-31', cityCode: 'dammam', districtKey: 'a' };
const row = { manager_id: 1, task_date: '2026-10-31', city_code: 'dammam', district_key: 'A', used_orders: '2', used_devices: '5' };
function snapshot(loads=[row]) {return { dateFrom:'2026-10-31', dateTo:'2026-11-01', incompleteCount:0, loads };}
it('sums all cities globally, all districts for a city policy, and only the chosen district for an override', () => {
  const loads=snapshot([row,{...row,district_key:'B',used_orders:3,used_devices:7},
    {...row,city_code:'khobar',used_orders:1,used_devices:4},
    {...row,task_date:'2026-11-01',used_orders:99,used_devices:99}]);
  assert.deepEqual(readAssignmentCapacity(loads,params),{global:{orders:6,devices:16},area:{orders:2,devices:5}});
  assert.equal(readAssignmentCapacity(loads,{...params,districtKey:''}).area.orders,5);
});
it('rejects incomplete, duplicate, invalid, unsafe, and out-of-window source rows', () => {
  for (const loads of [[row,row],[{...row,used_devices:-1}],[{...row,used_orders:'9007199254740993'}],
    [{...row,task_date:'2026-11-02'}],[{...row,city_code:''}]]) {
    assert.equal(readAssignmentCapacity(snapshot(loads),params).error,'CAPACITY_INCOMPLETE');
  }
  assert.equal(readAssignmentCapacity({...snapshot(),dateTo:'2026-10-30'},params).error,'CAPACITY_DATE_RANGE');
});
it('projects hard independent limits without mutating load or allowing a missing limit', () => {
  const before={global:{orders:9,devices:38},area:{orders:9,devices:38}};
  const limits={global:{daily_orders:10,daily_devices:40},area:{daily_orders:10,daily_devices:40}};
  assert.deepEqual(projectAssignmentCapacity(before,limits,2).reasonCodes,[]);
  assert.deepEqual(projectAssignmentCapacity(before,limits,3).reasonCodes,['DAILY_DEVICE_LIMIT']);
  assert.equal(before.global.devices,38);
  assert.equal(projectAssignmentCapacity(before,{...limits,global:null},2).error,'INVALID_MANAGER_LIMITS');
});
