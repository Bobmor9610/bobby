import assert from 'node:assert/strict';
import { it } from 'node:test';
import { evaluateAssignment, previewAssignmentBatch } from '../src/services/assignmentPolicyEngine.js';
import { createAssignmentCityResolver } from '../src/services/assignmentGeographyService.js';

const day = '2026-10-31';
function fixture() {
  return {
    order: { id: 99, city: 'Dammam', district: 'A', taskDate: day, deviceCount: 2, status: 'pending' },
    cityResolver: createAssignmentCityResolver([{ code: 'dammam', nameEn: 'Dammam' }, { code: 'khobar', nameEn: 'Khobar' }]),
    policySnapshot: { version: 4, policies: [{
      policy_key: 'dammam', city_code: 'dammam', district_key: '', valid_from: day, valid_to: '2026-11-30', enabled: true,
      strategy: 'balanced', excel_mode: 'disabled', unmatched_action: 'review',
      managers: [1,2,3].map((id) => ({ manager_id: id, enabled: true, daily_orders: 10, daily_devices: 40, priority: id })),
    }], managerLimits: [1,2,3].map((id) => ({ manager_id: id, daily_orders: 20, daily_devices: 80 })) },
    managers: [1,2,3].map((id) => ({ id, teamRole: 'manager', managerTechnicianId: null, status: 'available', accountStatus: 'active', coverageCityCodes: ['dammam','khobar'] })),
    capacitySnapshot: { dateFrom: day, dateTo: '2026-11-01', incompleteCount: 0, loads: [] },
  };
}
function load(manager_id, used_orders, used_devices, overrides = {}) {
  return { manager_id, task_date: day, city_code: 'dammam', district_key: 'A', used_orders, used_devices, ...overrides };
}
it('chooses deterministically from several managers with independent hard order/device limits', () => {
  const f = fixture();
  f.capacitySnapshot.loads = [load(1,9,38), load(2,10,20), load(3,10,40)];
  const result = evaluateAssignment(f);
  assert.equal(result.action, 'assign');
  assert.equal(result.managerId, 1);
  assert.equal(result.policyVersion, 4);
  assert.equal(result.capacityBefore.area.orders, 9);
  assert.equal(result.capacityAfter.area.devices, 40);
  assert.equal(result.capacityAfter.global.devices, 40);
  f.order.deviceCount = 3;
  const rejected = evaluateAssignment(f);
  assert.equal(rejected.action, 'review');
  assert(rejected.reasonCodes.includes('DAILY_ORDER_LIMIT'));
  assert(rejected.reasonCodes.includes('DAILY_DEVICE_LIMIT'));
});
it('assigns QAS through its own active Qassim policy without an Excel or caller city code', () => {
  const f = fixture();
  f.cityResolver = createAssignmentCityResolver([{ code: 'qassim', nameEn: 'Qassim' }, { code: 'buraidah', nameEn: 'Buraidah' }]);
  f.order.city = 'QAS';
  f.policySnapshot.policies[0].city_code = 'qassim';
  f.managers.forEach((manager) => { manager.coverageCityCodes = ['qassim']; });
  assert.equal(evaluateAssignment(f).action, 'assign');
  f.policySnapshot.policies[0].enabled = false;
  assert.equal(evaluateAssignment(f).action, 'review');
  f.policySnapshot.policies[0].enabled = true;
  f.order.city = 'Buraydah';
  assert.equal(evaluateAssignment(f).action, 'review');
});
it('balances projected utilization and resolves ties by stable numeric ID, not names or input order', () => {
  const f = fixture();
  f.capacitySnapshot.loads = [load(1,8,10), load(2,1,30)];
  assert.equal(evaluateAssignment(f).managerId, 3);
  f.managers.reverse(); f.policySnapshot.policies[0].managers.reverse();
  assert.equal(evaluateAssignment(f).managerId, 3);
  f.capacitySnapshot.loads = [];
  assert.equal(evaluateAssignment(f).managerId, 1);
});
it('applies explicit priority only among available members of the selected area pool', () => {
  const f = fixture();
  f.policySnapshot.policies[0].strategy = 'priority';
  f.managers[0].status = 'unavailable';
  f.policySnapshot.policies[0].managers[1].enabled = false;
  f.managers.push({ ...f.managers[2], id: 4 });
  assert.equal(evaluateAssignment(f).managerId, 3);
  f.managers[2].coverageCityCodes = ['khobar'];
  assert.equal(evaluateAssignment(f).action, 'review');
});
it('checks global capacity across other cities while keeping different work dates separate', () => {
  const f = fixture();
  f.policySnapshot.policies[0].managers = [f.policySnapshot.policies[0].managers[0]];
  f.capacitySnapshot.loads = [load(1,19,79,{city_code:'khobar'})];
  assert(evaluateAssignment(f).reasonCodes.includes('DAILY_DEVICE_LIMIT'));
  f.capacitySnapshot.loads[0].task_date = '2026-11-01';
  assert.equal(evaluateAssignment(f).action,'assign');
  f.policySnapshot.managerLimits[0].daily_orders = 0;
  assert(evaluateAssignment(f).reasonCodes.includes('DAILY_ORDER_LIMIT'));
});
it('selects an exact district policy before city default and never falls back from a full district pool', () => {
  const f = fixture();
  const city = f.policySnapshot.policies[0];
  const district = { ...city, policy_key:'district-a', district_key:'A', managers:[{...city.managers[1],daily_orders:0}] };
  f.policySnapshot.policies.push(district);
  assert.equal(evaluateAssignment(f).policyKey,'district-a');
  assert.equal(evaluateAssignment(f).action,'review');
  district.managers[0].daily_orders=10;
  assert.equal(evaluateAssignment(f).managerId,2);
  f.policySnapshot.policies.push({...district,policy_key:'duplicate'});
  assert(evaluateAssignment(f).reasonCodes.includes('POLICY_CONFLICT'));
});
it('keeps Excel optional: disabled ignores it, prefer ranks it, match-only never bypasses capacity or area membership', () => {
  const f = fixture(); const p = f.policySnapshot.policies[0];
  f.order.excelManagerId = 2;
  assert.equal(evaluateAssignment(f).managerId,1);
  p.excel_mode='prefer';
  assert.equal(evaluateAssignment(f).managerId,2);
  f.capacitySnapshot.loads=[load(2,10,40)];
  assert.equal(evaluateAssignment(f).managerId,1);
  p.excel_mode='match_only';
  assert.equal(evaluateAssignment(f).action,'review');
  f.order.excelManagerId=999;
  assert(evaluateAssignment(f).reasonCodes.includes('EXCEL_NO_ELIGIBLE_MATCH'));
  p.unmatched_action='area_pool';
  assert.equal(evaluateAssignment(f).managerId,1);
});
it('rejects uncertain dates, quantities, incomplete loads, protected assignments and unsupported options', () => {
  for (const date of ['', '2026-02-30', '2026-10-30T21:30:00Z']) {
    const f=fixture(); f.order.taskDate=date;
    assert(evaluateAssignment(f).reasonCodes.includes('INVALID_TASK_DATE'));
  }
  for (const quantity of [0,-1,1.5,undefined,'invalid']) {
    const f=fixture(); f.order.deviceCount=quantity;
    assert(evaluateAssignment(f).reasonCodes.includes('INVALID_DEVICE_COUNT'));
  }
  const f=fixture();
  f.capacitySnapshot.incompleteCount=1;
  assert(evaluateAssignment(f).reasonCodes.includes('CAPACITY_INCOMPLETE'));
  f.capacitySnapshot.incompleteCount=0; f.order.technicianId=2;
  assert(evaluateAssignment(f).reasonCodes.includes('ORDER_ALREADY_ASSIGNED'));
  f.order.technicianId=null; f.policySnapshot.policies[0].strategy='mystery';
  assert(evaluateAssignment(f).reasonCodes.includes('INVALID_POLICY'));
});
it('requires active top-level managers and complete limits instead of assuming unlimited capacity', () => {
  const f=fixture(); f.policySnapshot.policies[0].managers=f.policySnapshot.policies[0].managers.slice(0,1);
  f.managers[0].teamRole='member'; f.managers[0].managerTechnicianId=2;
  assert(evaluateAssignment(f).reasonCodes.includes('MANAGER_INELIGIBLE'));
  f.managers[0].teamRole='manager'; f.managers[0].managerTechnicianId=null;
  f.policySnapshot.managerLimits=[];
  assert(evaluateAssignment(f).reasonCodes.includes('INVALID_MANAGER_LIMITS'));
});
it('preserves frozen inputs and provides stable explanations', () => {
  const f=fixture();
  const freeze=(v)=>{ if(v && typeof v==='object'){Object.values(v).forEach(freeze);Object.freeze(v);} return v; };
  freeze(f);
  assert.deepEqual(evaluateAssignment(f),evaluateAssignment(f));
  assert(evaluateAssignment(f).reasonCodes.includes('BALANCED_SELECTION'));
});
it('rejects contradictory date and quantity fields rather than selecting a convenient value', () => {
  const f=fixture(); f.order.scheduled_date=day; f.order.scheduledDate='2026-11-01';
  assert(evaluateAssignment(f).reasonCodes.includes('INVALID_TASK_DATE'));
  delete f.order.scheduledDate;
  f.order.ac_count=3;
  assert(evaluateAssignment(f).reasonCodes.includes('INVALID_DEVICE_COUNT'));
});

it('reserves proposed load only within a deterministic preview and never overfills the last slots', () => {
  const f=fixture();
  f.policySnapshot.policies[0].managers=f.policySnapshot.policies[0].managers.slice(0,1);
  f.policySnapshot.policies[0].managers[0].daily_orders=1;
  const orders=[{...f.order,id:102},{...f.order,id:101}];
  const before=JSON.stringify(f.capacitySnapshot);
  const results=previewAssignmentBatch({...f,orders});
  assert.deepEqual(results.map((r)=>[r.orderId,r.action]),[[101,'assign'],[102,'review']]);
  assert.equal(JSON.stringify(f.capacitySnapshot),before);
  assert.throws(()=>previewAssignmentBatch({...f,orders:[orders[0],orders[0]]}),/unique/);
});
it('never exceeds either limit across a matrix of counts and quantities', () => {
  for (let usedOrders=0;usedOrders<=3;usedOrders++) {
    for(let usedDevices=0;usedDevices<=6;usedDevices++) {
      for(let devices=1;devices<=3;devices++) {
        const f=fixture(); const p=f.policySnapshot.policies[0];
        p.managers=[{...p.managers[0],daily_orders:3,daily_devices:6}];
        f.order.deviceCount=devices;
        f.capacitySnapshot.loads=[load(1,usedOrders,usedDevices)];
        const result=evaluateAssignment(f);
        assert.equal(result.action==='assign',usedOrders+1<=3 && usedDevices+devices<=6);
      }
    }
  }
});
it('pauses a disabled district explicitly and rejects terminal work without consulting Excel', () => {
  const f=fixture(); const p=f.policySnapshot.policies[0];
  f.policySnapshot.policies.push({...p,policy_key:'paused',district_key:'A',enabled:false});
  assert(evaluateAssignment(f).reasonCodes.includes('AREA_POLICY_DISABLED'));
  f.order.status='completed';f.order.excelManagerId=1;
  assert(evaluateAssignment(f).reasonCodes.includes('ORDER_INACTIVE'));
});
it('rejects malformed identity and policy shapes instead of coercing booleans to IDs', () => {
  const f=fixture(); f.managers[0].id=true;
  assert(evaluateAssignment(f).reasonCodes.includes('INVALID_MANAGER_FACTS'));
  const g=fixture(); delete g.policySnapshot.policies[0].policy_key;
  assert(evaluateAssignment(g).reasonCodes.includes('INVALID_POLICY'));
});
