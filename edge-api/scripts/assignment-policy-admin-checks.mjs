import assert from 'node:assert/strict';
import { createAssignmentPolicyAdminService } from '../src/services/assignmentPolicyAdminService.js';

// Runs the assignments-section policy service against the real policy SQL in the harness
// database. Every save keeps the manager's current global limits and adds only a disabled
// policy, so later checks see the same capacity they expect.
export async function runAssignmentPolicyAdminChecks({ value, literal }) {
  const audits = [];
  const service = createAssignmentPolicyAdminService({
    getDatabase: () => ({
      referenceCatalogs: { listActive: () => ({ cities: [{ code: 'dammam', nameAr: 'الدمام', nameEn: 'Dammam' }] }) },
      assignmentPolicies: {
        readSnapshot: () => value('select public.read_assignment_policy_snapshot();'),
        readManagerFacts: () => value('select public.read_assignment_manager_facts();'),
        readCapacitySnapshot: ({ dateFrom, dateTo }) => value(`select public.read_assignment_capacity_snapshot(${literal(dateFrom)},${literal(dateTo)});`),
        saveAreaPolicy: ({ expectedVersion, actorUserId, reason, policy, managers, managerLimits }) => value(
          `select public.save_assignment_area_policy(${expectedVersion},${actorUserId},${literal(reason)},${literal(JSON.stringify(policy))},${literal(JSON.stringify(managers))},${literal(JSON.stringify(managerLimits))});`,
        ),
      },
    }),
    requireRoles: async () => ({ sub: '1', role: 'admin' }),
    readJson: (request) => request.json(),
    json: (body, status) => ({ body, status }),
    writeAuditLog: async (_env, _request, event) => audits.push(event),
  });
  const put = (body) => new Request('https://synthetic.invalid/policies', { method: 'PUT', body: JSON.stringify(body) });

  const read = await service.read(new Request('https://synthetic.invalid'), {}, new URL('https://synthetic.invalid/?date=2026-10-31'));
  assert.equal(read.status, 200);
  assert.ok(read.body.managers.some((manager) => manager.id === 10 && manager.coverageCityCodes.includes('dammam')));
  assert.ok(read.body.policies.some((policy) => policy.policy_key === 'dammam' && policy.enabled));
  const load = read.body.capacity.loads.find((entry) => entry.managerId === 10);
  assert.ok(load && load.usedOrders > 0, 'real assigned orders appear in the per-manager load');

  const limits = read.body.managerLimits.find((limit) => Number(limit.manager_id) === 10);
  const command = (overrides = {}) => ({
    expectedVersion: read.body.version,
    reason: 'harness: disabled district policy',
    policy: {
      policyKey: 'dammam-harness', cityCode: 'dammam', districtKey: 'b', validFrom: '2026-10-31', validTo: '2026-11-01',
      enabled: false, strategy: 'priority', excelMode: 'prefer', unmatchedAction: 'area_pool',
    },
    managers: [{ managerId: 10, enabled: true, dailyOrders: 0, dailyDevices: 0, priority: 0 }],
    managerLimits: [{ managerId: 10, dailyOrders: limits.daily_orders, dailyDevices: limits.daily_devices }],
    ...overrides,
  });

  const saved = await service.save(put(command()), {});
  assert.equal(saved.status, 200);
  assert.equal(saved.body.version, read.body.version + 1);
  const stored = saved.body.snapshot.policies.find((policy) => policy.policy_key === 'dammam-harness');
  assert.deepEqual(
    [stored.district_key, stored.enabled, stored.strategy, stored.excel_mode, stored.managers[0].daily_orders],
    ['b', false, 'priority', 'prefer', 0],
  );
  assert.equal(audits.at(-1).action, 'assignment_area_policy_saved');

  const stale = await service.save(put(command()), {});
  assert.deepEqual([stale.status, stale.body.code, stale.body.version], [409, 'ASSIGNMENT_POLICY_VERSION_CONFLICT', read.body.version + 1]);

  // An enabled city-wide policy overlapping the existing "dammam" policy is rejected by SQL.
  const overlap = await service.save(put(command({
    expectedVersion: read.body.version + 1,
    policy: { ...command().policy, policyKey: 'dammam-overlap', districtKey: '', enabled: true },
    managers: [{ managerId: 10, enabled: true, dailyOrders: 1, dailyDevices: 1, priority: 0 }],
  })), {});
  assert.deepEqual([overlap.status, overlap.body.code], [422, 'ASSIGNMENT_POLICY_OVERLAP']);
  assert.equal(value('select public.read_assignment_policy_snapshot();').version, read.body.version + 1, 'a rejected save leaves the version unchanged');
}
