import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import test from 'node:test';
import * as stagingSeed from '../scripts/seed-staging-e2e.mjs';
import {
  STAGING_SUPABASE_URL,
  STAGING_LIFECYCLE_EMAIL,
  STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
  assertStagingTarget,
  buildSeedAccounts,
  buildStagingAuthPassword,
  seedStagingE2E,
} from '../scripts/seed-staging-e2e.mjs';

const seedEnv = {
  E2E_EMAIL: 'admin@e2e.invalid',
  E2E_PASSWORD: 'staging-only-password',
};

test('uses an isolated project code for school import E2E', () => {
  assert.match(stagingSeed.STAGING_PROJECT_CODE, /^E2E-SCHOOL-IMPORT-/);
  assert.equal(stagingSeed.STAGING_SUPABASE_REF, 'vujcasxqmzltfmstijwu');
});

test('uses exact deterministic national and Eastern geography fixture identities', () => {
  assert.equal(stagingSeed.assertStagingGeographyProjectCode(stagingSeed.STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE), stagingSeed.STAGING_NATIONAL_GEOGRAPHY_PROJECT_CODE);
  assert.equal(stagingSeed.assertStagingGeographyProjectCode(stagingSeed.STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE), stagingSeed.STAGING_EASTERN_GEOGRAPHY_PROJECT_CODE);
  assert.throws(() => stagingSeed.assertStagingGeographyProjectCode('E2E-GEOGRAPHY-ANYTHING'), /exact isolated/);
  assert.deepEqual(stagingSeed.STAGING_WESTERN_CANCELED_AREA_CODES, ['JED', 'TIF', 'MED', 'YNB', 'MAH', 'ULA', 'MKK', 'QNF', 'LTH']);
  assert.deepEqual(stagingSeed.STAGING_EASTERN_CITY_CODES, ['abqaiq', 'ahsa', 'dammam', 'jubail', 'khafji', 'khobar', 'qatif', 'ras_tanura']);
});

test('geography fixtures use audited RPC commands and exact-code constrained delivery projection', async () => {
  const source = await readFile(new URL('../scripts/seed-staging-e2e.mjs', import.meta.url), 'utf8');
  const fixtureStart = source.indexOf('export async function seedStagingGeographyFixtures');
  assert.ok(fixtureStart >= 0);
  assert.match(source, /create_project_workspace/);
  assert.match(source, /save_project_geography/);
  assert.match(source, /save_project_configuration_catalog/);
  assert.match(source, /create_project_site_import_preview/);
  assert.match(source, /commit_project_site_import/);
  assert.match(source, /assertStagingGeographyProjectCode/);
  const fixtureSource = source.slice(source.indexOf('async function seedStagingNationalGeographyFixture'), source.indexOf('export async function seedStagingGeographyFixtures'));
  assert.doesNotMatch(fixtureSource, /\b(?:insert|update|delete)\s+into?\s+public\.projects\b/i);
  assert.doesNotMatch(fixtureSource, /\bdelete\s+from\s+public\.(?:project_areas|project_area_cities|project_equipment_types|project_site_imports|project_sites)\b/i);
  assert.match(fixtureSource, /did not converge to the canonical geography state/);
  assert.match(fixtureSource, /did not converge to the exact approved city scope/);
  assert.match(fixtureSource, /if \(!existingCodes\.has\(code\)\)/);
  assert.match(source, /exact nine canceled Western area records/);
  assert.match(source, /cannot be safely reconciled/);
  assert.match(source, /matching interrupted preview is resumed/);
  assert.match(source, /assertEasternFixtureFinalReadback/);
  assert.match(source, /E2E_EASTERN_EXECUTION_NOT_SAFE_TO_RESET/);
  assert.match(source, /can_view_evidence=false/);
});

test('Eastern fixture validators accept exact replay convergence and fail closed on stale partial replay state', () => {
  const fixture = { source_revision: 1 };
  const sites = [
    { id: 11, site_code: 'E2E-EAST-DMM-1', name: 'E2E Eastern School One', site_type: 'school', project_area_id: 4, project_area_city_id: 9, education_office: 'شرق الدمام', status: 'active', source_presence_status: 'present', source_revision: 1, last_seen_import_id: 'import-1', project_site_equipment_targets: [{ equipment_type_code: 'window', baseline_unit_count: 2, source_import_id: 'import-1', source_presence_status: 'present' }, { equipment_type_code: 'split', baseline_unit_count: 1, source_import_id: 'import-1', source_presence_status: 'present' }] },
    { id: 12, site_code: 'E2E-EAST-DMM-2', name: 'E2E Eastern School Two', site_type: 'school', project_area_id: 4, project_area_city_id: 9, education_office: 'غرب الدمام', status: 'active', source_presence_status: 'present', source_revision: 1, last_seen_import_id: 'import-1', project_site_equipment_targets: [{ equipment_type_code: 'window', baseline_unit_count: 0, source_import_id: 'import-1', source_presence_status: 'present' }, { equipment_type_code: 'split', baseline_unit_count: 3, source_import_id: 'import-1', source_presence_status: 'present' }] },
  ];
  stagingSeed.assertEasternFixtureRegistryState({ fixture, easternAreaId: 4, dammamCityId: 9, imports: [{ id: 'import-1', status: 'committed', content_sha256: 'expected', unique_school_count: 2, window_unit_count: 2, split_unit_count: 4 }], sites, expectedImportHash: 'expected' });
  const configuration = { id: 50, status: 'published', version_number: 1, version: 3, source_revision: 1 };
  const configState = {
    configuration, easternAreaId: 4, sourceRevision: 1,
    areas: [{ project_area_id: 4, code: 'EST', status: 'active', team_count: 1, daily_capacity: 4 }],
    targets: [{ equipment_type_id: 1, target_unit_count: 2, target_school_count: 1 }, { equipment_type_id: 2, target_unit_count: 4, target_school_count: 2 }],
    siteTargets: [{ project_site_id: 11, equipment_type_id: 1, baseline_unit_count: 2, source_revision: 1, source_import_id: 'import-1', source_presence_status: 'present' }, { project_site_id: 11, equipment_type_id: 2, baseline_unit_count: 1, source_revision: 1, source_import_id: 'import-1', source_presence_status: 'present' }, { project_site_id: 12, equipment_type_id: 1, baseline_unit_count: 0, source_revision: 1, source_import_id: 'import-1', source_presence_status: 'present' }, { project_site_id: 12, equipment_type_id: 2, baseline_unit_count: 3, source_revision: 1, source_import_id: 'import-1', source_presence_status: 'present' }],
    equipmentById: new Map([[1, 'window'], [2, 'split']]), siteById: new Map([[11, 'E2E-EAST-DMM-1'], [12, 'E2E-EAST-DMM-2']]), committedImportId: 'import-1',
  };
  stagingSeed.assertEasternFixtureConfigurationState(configState);
  assert.throws(() => stagingSeed.assertEasternFixtureConfigurationState({ ...configState, targets: [{ equipment_type_id: 1, target_unit_count: 9, target_school_count: 1 }] }), /configuration target/i);
  const execution = { customerAccess: { status: 'active', can_view_evidence: false }, team: { id: 8, team_code: 'E2E-EAST-TEAM', status: 'active', project_area_id: 4 }, members: [{ user_id: 20, member_role: 'lead', status: 'active' }, { user_id: 21, member_role: 'member', status: 'active' }], executions: [{ project_site_id: 11, project_area_id: 4, team_id: 8, assigned_user_id: 21, stage: 'assigned' }], events: [], evidence: [], equipmentExecutions: [], easternAreaId: 4, siteId: 11, customerId: 19, managerId: 20, technicianId: 21 };
  stagingSeed.assertEasternFixtureReadOnlyExecutionState(execution);
  assert.throws(() => stagingSeed.assertEasternFixtureReadOnlyExecutionState({ ...execution, evidence: [{ id: 1 }] }), /cannot be safely reset/i);
});

test('uses an exact isolated operations order fixture for submitted-search E2E', () => {
  assert.match(stagingSeed.STAGING_OPERATIONS_ORDER_REFERENCE, /^E2E-OPS-SEARCH-/);
  assert.match(stagingSeed.STAGING_OPERATIONS_ORDER_PHONE, /^05\d{8}$/);
  assert.deepEqual(stagingSeed.stagingOperationsOrderSummary(), {
    requestNumber: stagingSeed.STAGING_OPERATIONS_ORDER_REFERENCE,
    phone: stagingSeed.STAGING_OPERATIONS_ORDER_PHONE,
  });
});

test('operations search fixture replaces only its exact Staging reference', async () => {
  const calls = [];
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    rpc(name, args) { calls.push(['rpc', name, args]); return Promise.resolve({ data: { outcome: 'updated' }, error: null }); },
    from(table) {
      assert.equal(table, 'service_orders');
      return {
        delete() { calls.push(['delete']); return this; },
        eq(column, value) { calls.push(['eq', column, value]); return Promise.resolve({ error: null }); },
        insert(row) { calls.push(['insert', row]); return this; },
        select(columns) { calls.push(['select', columns]); return this; },
        single() { return Promise.resolve({ data: { id: 77 }, error: null }); },
      };
    },
  };

  const result = await stagingSeed.seedStagingOperationsOrder(client, 10, 21);
  assert.equal(result.orderId, 77);
  assert.deepEqual(calls[1], ['eq', 'request_number', stagingSeed.STAGING_OPERATIONS_ORDER_REFERENCE]);
  assert.equal(calls[2][1].request_number, stagingSeed.STAGING_OPERATIONS_ORDER_REFERENCE);
  assert.equal(calls[2][1].closure_policy, 'internal_direct');
  assert.equal(calls[2][1].city_code, 'riyadh');
  assert.equal(calls[2][1].ac_count, 1);
  assert.equal(calls[2][1].scheduled_date, '2030-01-01');
  assert.equal(calls[2][1].technician_id, undefined);
  assert.equal(calls[2][1].phone, stagingSeed.STAGING_OPERATIONS_ORDER_PHONE);
  assert.equal(calls[2][1].created_by_user_id, 10);
  assert.deepEqual(calls[4], ['rpc', 'apply_manual_order_assignment', {
    p_order_id: 77,
    p_expected_technician_id: null,
    p_technician_id: 21,
    p_audit_entry: { reason: 'Assign isolated Staging operations search fixture' },
    p_actor: { id: 10, role: 'admin' },
    p_request_context: {},
    p_notifications: [],
  }]);
});

test('customer service intake cleanup removes only exact fixture follow-ups before complaints', async () => {
  const calls = [];
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      let operation = '';
      return {
        select(columns) { operation = 'select'; calls.push([table, 'select', columns]); return this; },
        delete() { operation = 'delete'; calls.push([table, 'delete']); return this; },
        like(column, value) {
          calls.push([table, 'like', column, value]);
          return Promise.resolve({ data: operation === 'select' ? [{ id: 17 }, { id: 19 }] : null, error: null });
        },
        in(column, ids) { calls.push([table, 'in', column, ids]); return Promise.resolve({ error: null }); },
      };
    },
  };
  const statements = [];
  await stagingSeed.cleanupStagingCustomerServiceOrders(client, { executeSql: async (sql) => {
    calls.push(['administrative SQL']); statements.push(sql);
  } });
  assert.equal(statements.length, 1);
  assert.match(statements[0], /delete from public\.customer_follow_ups f using public\.complaint_cases c/);
  assert.match(statements[0], /f\.complaint_case_id = c\.id/);
  assert.match(statements[0], /c\.id in \('17'::bigint,'19'::bigint\)/);
  assert.ok(statements[0].includes(`c.reference like '${stagingSeed.STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%'`));
  assert.match(statements[0], /delete from public\.complaint_cases c/);
  assert.deepEqual(calls, [
    ['complaint_cases', 'select', 'id'],
    ['complaint_cases', 'like', 'reference', `${stagingSeed.STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`],
    ['administrative SQL'],
    ['service_orders', 'delete'],
    ['service_orders', 'like', 'request_number', `${stagingSeed.STAGING_CUSTOMER_SERVICE_ORDER_PREFIX}%`],
  ]);
});

test('customer service cleanup stops before deletion when fixture lookup fails', async () => {
  let deletes = 0;
  await assert.rejects(() => stagingSeed.cleanupStagingCustomerServiceOrders({
    supabaseUrl: STAGING_SUPABASE_URL,
    from() { return {
      select() { return this; },
      like() { return Promise.resolve({ error: { message: 'lookup unavailable' } }); },
      delete() { deletes += 1; throw new Error('unexpected deletion'); },
    }; },
  }), /find isolated customer service E2E complaints/);
  assert.equal(deletes, 0);
});

test('customer service cleanup skips complaint deletion when no fixture complaint exists', async () => {
  const calls = [];
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      let operation = '';
      return {
        select() { operation = 'select'; return this; },
        delete() { operation = 'delete'; calls.push([table, 'delete']); return this; },
        like() { return Promise.resolve({ data: operation === 'select' ? [] : null, error: null }); },
      };
    },
  };
  await stagingSeed.cleanupStagingCustomerServiceOrders(client, {
    executeSql: async () => { throw new Error('unexpected administrative deletion'); },
  });
  assert.deepEqual(calls, [['service_orders', 'delete']]);
});

test('customer service intake cleanup rejects a Production client before mutation', async () => {
  let fromCalls = 0;
  await assert.rejects(
    () => stagingSeed.cleanupStagingCustomerServiceOrders({
      supabaseUrl: 'https://ebpdlfweiojtqwrragzc.supabase.co',
      from() { fromCalls += 1; },
    }),
    /safety gate rejected/,
  );
  assert.equal(fromCalls, 0);
});

test('operations search fixture requires a scoped technician manager before mutation', async () => {
  let fromCalls = 0;
  await assert.rejects(
    () => stagingSeed.seedStagingOperationsOrder({
      supabaseUrl: STAGING_SUPABASE_URL,
      from() { fromCalls += 1; },
    }, 10, 0),
    /technician manager id/,
  );
  assert.equal(fromCalls, 0);
});

test('operations search fixture rejects a Production client before mutation', async () => {
  let fromCalls = 0;
  await assert.rejects(
    () => stagingSeed.seedStagingOperationsOrder({
      supabaseUrl: 'https://ebpdlfweiojtqwrragzc.supabase.co',
      from() { fromCalls += 1; },
    }, 10),
    /safety gate rejected/,
  );
  assert.equal(fromCalls, 0);
});

test('guards command-center fixtures with exact Staging identifiers', () => {
  assert.equal(stagingSeed.STAGING_SUPABASE_REF, 'vujcasxqmzltfmstijwu');
  assert.match(stagingSeed.STAGING_COMMAND_CENTER_PROJECT_CODE, /^E2E-COMMAND-CENTER-/);
  assert.equal(
    stagingSeed.assertStagingCommandCenterProjectCode(stagingSeed.STAGING_COMMAND_CENTER_PROJECT_CODE),
    stagingSeed.STAGING_COMMAND_CENTER_PROJECT_CODE,
  );
  assert.throws(
    () => stagingSeed.assertStagingCommandCenterProjectCode('SCHOOL-COMMAND-CENTER-STAGING'),
    /isolated command-center prefix/,
  );
});

test('project workspace seed commands replay a complete admin receipt contract per fixture', async () => {
  const fixtures = [
    ['school import', stagingSeed.seedStagingSchoolImportProject],
    ['command center', stagingSeed.seedStagingCommandCenterProject],
  ];
  const receiptKeys = [];

  for (const [fixtureName, seed] of fixtures) {
    const calls = [];
    let geographySaved = false;
    const fixtureAreas = fixtureName === 'school import'
      ? [{ id: 501, code: 'E2E-RYD', region_code: 'riyadh' }]
      : [{ id: 601, code: 'E2E-CMD-RYD', region_code: 'riyadh' }, { id: 602, code: 'E2E-CMD-JED', region_code: 'makkah' }];
    const fixtureCities = fixtureName === 'school import'
      ? [{ project_area_id: 501, city_code: 'riyadh', status: 'active' }]
      : [{ project_area_id: 601, city_code: 'riyadh', status: 'active' }, { project_area_id: 602, city_code: 'jeddah', status: 'active' }];
    const client = {
      supabaseUrl: STAGING_SUPABASE_URL,
      async rpc(name, payload) {
        calls.push({ name, payload });
        if (name === 'save_project_geography') geographySaved = true;
        return { data: { project_id: 91 }, error: null };
      },
    };

    client.from = (table) => {
      return {
        select() { return this; },
        eq() { return this; },
        order() {
          assert.equal(table, 'project_areas');
          return Promise.resolve({ data: fixtureAreas, error: null });
        },
        then(resolve) {
          assert.equal(table, 'project_area_cities');
          return Promise.resolve({ data: geographySaved ? fixtureCities : [], error: null }).then(resolve);
        },
      };
    };

    await seed(client, 41, { cleanup: async () => {} });
    await seed(client, 41, { cleanup: async () => {} });

    assert.equal(calls.length, 3, `${fixtureName} should create twice and save converged geography only once`);
    const [first, firstGeography, replay] = calls;
    assert.equal(first.name, 'create_project_workspace');
    assert.equal(first.payload.p_created_by_user_id, 41);
    assert.equal(first.payload.p_actor_role, 'admin');
    assert.ok(first.payload.p_idempotency_key.startsWith('staging-e2e-project-workspace:create:'));
    receiptKeys.push(first.payload.p_idempotency_key);
    assert.match(first.payload.p_command_fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(
      first.payload.p_command_fingerprint,
      createHash('sha256').update(JSON.stringify({
        project: first.payload.p_project,
        areas: first.payload.p_areas,
      })).digest('hex'),
      `${fixtureName} fingerprint must bind the RPC project and areas payload`,
    );
    assert.equal(replay.payload.p_idempotency_key, first.payload.p_idempotency_key);
    assert.equal(replay.payload.p_command_fingerprint, first.payload.p_command_fingerprint);
    assert.equal(firstGeography.name, 'save_project_geography');
    assert.equal(firstGeography.payload.p_actor_user_id, 41);
    assert.equal(firstGeography.payload.p_actor_role, 'admin');
    assert.equal(firstGeography.payload.p_expected_version, 1);
    assert.deepEqual(
      firstGeography.payload.p_areas,
      fixtureName === 'school import'
        ? [{ projectAreaId: 501, regionCode: 'riyadh', cityCodes: ['riyadh'] }]
        : [
          { projectAreaId: 601, regionCode: 'riyadh', cityCodes: ['riyadh'] },
          { projectAreaId: 602, regionCode: 'makkah', cityCodes: ['jeddah'] },
        ],
    );
  }

  assert.equal(new Set(receiptKeys).size, receiptKeys.length, 'fixture receipt keys must remain namespace-distinct');
});

test('school-import and command-center seeds reject missing or ambiguous owned fixture areas before saving geography', async () => {
  const seeds = [
    ['school import', stagingSeed.seedStagingSchoolImportProject],
    ['command center', stagingSeed.seedStagingCommandCenterProject],
  ];
  for (const [name, seed] of seeds) {
    const calls = [];
    const client = {
      supabaseUrl: STAGING_SUPABASE_URL,
      async rpc(rpcName, payload) {
        calls.push([rpcName, payload]);
        return { data: { project_id: 91 }, error: null };
      },
      from(table) {
        return {
          select() { return this; },
          eq() { return this; },
          order() {
            assert.equal(table, 'project_areas');
            return Promise.resolve({ data: [], error: null });
          },
        };
      },
    };
    await assert.rejects(() => seed(client, 41, { cleanup: async () => {} }), /fixture area identities are invalid/i);
    assert.deepEqual(calls.map(([rpcName]) => rpcName), ['create_project_workspace'], name);
  }
});

test('project workspace seed commands use source-neutral canonical creation payloads', async () => {
  const fixtures = [
    ['school import', stagingSeed.seedStagingSchoolImportProject, 'regional', 'riyadh'],
    ['command center', stagingSeed.seedStagingCommandCenterProject, 'national', null],
  ];

  for (const [fixtureName, seed, scopeType, scopeRegionCode] of fixtures) {
    let payload;
    let geographySaved = false;
    const fixtureAreas = fixtureName === 'school import'
      ? [{ id: 501, code: 'E2E-RYD', region_code: 'riyadh' }]
      : [{ id: 601, code: 'E2E-CMD-RYD', region_code: 'riyadh' }, { id: 602, code: 'E2E-CMD-JED', region_code: 'makkah' }];
    const fixtureCities = fixtureName === 'school import'
      ? [{ project_area_id: 501, city_code: 'riyadh', status: 'active' }]
      : [{ project_area_id: 601, city_code: 'riyadh', status: 'active' }, { project_area_id: 602, city_code: 'jeddah', status: 'active' }];
    await seed({
      supabaseUrl: STAGING_SUPABASE_URL,
      async rpc(name, received) {
        if (name === 'create_project_workspace') payload = received;
        if (name === 'save_project_geography') geographySaved = true;
        return { data: { project_id: 91 }, error: null };
      },
      from(table) {
        return {
          select() { return this; },
          eq() { return this; },
          order() {
            assert.equal(table, 'project_areas');
            return Promise.resolve({ data: fixtureAreas, error: null });
          },
          then(resolve) {
            assert.equal(table, 'project_area_cities');
            return Promise.resolve({ data: geographySaved ? fixtureCities : [], error: null }).then(resolve);
          },
        };
      },
    }, 41, { cleanup: async () => {} });

    assert.equal(payload.p_project.scopeType, scopeType, fixtureName);
    assert.equal(payload.p_project.countryCode, 'SA', fixtureName);
    assert.equal(payload.p_project.scopeRegionCode, scopeRegionCode, fixtureName);
    assert.deepEqual(payload.p_areas.map((area) => area.sortOrder), payload.p_areas.map((_area, index) => index + 1));
    for (const area of payload.p_areas) {
      assert.match(area.regionCode, /^[a-z0-9][a-z0-9_:-]{0,63}$/, `${fixtureName} area region`);
      assert.ok(area.targets.length >= 1 && area.targets.length <= 20, `${fixtureName} target count`);
      for (const target of area.targets) {
        assert.equal(target.unitCount, 0, `${fixtureName} target units`);
        assert.equal(target.siteAllocationCount, 0, `${fixtureName} target schools`);
      }
    }
  }
});

test('geography workspace creation shares the canonical normalizer and audit actor', async () => {
  const payload = await stagingSeed.buildStagingGeographyWorkspaceSeedCommand({
    project: {
      projectCode: 'E2E-GEOGRAPHY-CONTRACT',
      name: 'Geography contract fixture',
      status: 'planned',
      installationStartDate: '',
      targetCompletionDate: '   ',
      scopeType: 'regional',
      countryCode: 'SA',
      scopeRegionCode: 'eastern',
    },
    areas: [{
      code: 'EST',
      name: 'Eastern',
      regionCode: 'eastern',
      plannedStartDate: '',
      targetCompletionDate: ' ',
      allocatedTeamCount: 0,
      targets: [{
        equipmentTypeCode: 'window',
        equipmentTypeName: 'Window',
        unitCount: 0,
        siteAllocationCount: 0,
      }],
    }],
    admin: { id: 41, email: 'admin@example.test' },
  });

  assert.deepEqual(
    {
      status: payload.p_project.status,
      installationStartDate: payload.p_project.installationStartDate,
      targetCompletionDate: payload.p_project.targetCompletionDate,
      areaStatus: payload.p_areas[0].status,
      plannedStartDate: payload.p_areas[0].plannedStartDate,
      areaCompletionDate: payload.p_areas[0].targetCompletionDate,
      actorEmail: payload.p_actor.email,
      idempotencyKey: payload.p_idempotency_key,
    },
    {
      status: 'planned',
      installationStartDate: null,
      targetCompletionDate: null,
      areaStatus: 'planned',
      plannedStartDate: null,
      areaCompletionDate: null,
      actorEmail: 'admin@example.test',
      idempotencyKey: 'staging-e2e-geography-create:E2E-GEOGRAPHY-CONTRACT',
    },
  );
});

test('project workspace seed command binds a changed payload to a new fingerprint under its stable fixture receipt key', async () => {
  const fixture = {
    project: {
      projectCode: 'E2E-SEED-CONTRACT',
      name: 'Fixture one',
      scopeType: 'regional',
      countryCode: 'SA',
      scopeRegionCode: 'riyadh',
    },
    areas: [{
      code: 'E2E-RYD',
      name: 'Fixture Riyadh',
      regionCode: 'riyadh',
      targets: [{
        equipmentTypeCode: 'window',
        equipmentTypeName: 'Window',
        unitCount: 0,
        siteAllocationCount: 0,
      }],
    }],
  };
  const original = await stagingSeed.buildStagingProjectWorkspaceSeedCommand({
    ...fixture,
    createdByUserId: 41,
  });
  const changed = await stagingSeed.buildStagingProjectWorkspaceSeedCommand({
    ...fixture,
    project: { ...fixture.project, name: 'Fixture two' },
    createdByUserId: 41,
  });

  assert.equal(changed.p_idempotency_key, original.p_idempotency_key);
  assert.notEqual(changed.p_command_fingerprint, original.p_command_fingerprint);
});

test('Eastern canceled-area catalog fixture sends null for missing optional dates', () => {
  const catalogAreas = stagingSeed.buildEasternFixtureCatalogAreas([
    {
      id: 701,
      code: 'EST',
      name: '[E2E] Eastern',
      status: 'active',
      planned_start_date: '',
      target_completion_date: null,
      allocated_team_count: 1,
      parallel_group_code: 'E2E-EAST',
      sort_order: 1,
    },
    {
      id: 702,
      code: 'JED',
      name: '[E2E] Historical JED',
      status: 'planned',
      planned_start_date: '2026-09-01',
      target_completion_date: '2026-09-30',
      allocated_team_count: 0,
      parallel_group_code: '',
      sort_order: 2,
    },
  ]);
  const eastern = catalogAreas.find((area) => area.code === 'EST');
  const historical = catalogAreas.find((area) => area.code === 'JED');
  assert.deepEqual(
    { startDate: eastern.startDate, targetCompletionDate: eastern.targetCompletionDate },
    { startDate: null, targetCompletionDate: null },
  );
  assert.deepEqual(
    { startDate: historical.startDate, targetCompletionDate: historical.targetCompletionDate },
    { startDate: '2026-09-01', targetCompletionDate: '2026-09-30' },
  );
  assert.ok(catalogAreas.every((area) => area.startDate !== '' && area.targetCompletionDate !== ''));
});

test('Eastern derived-configuration builder sends null only for missing dates and retains invalid supplied text', () => {
  const build = (plannedStartDate) => stagingSeed.buildEasternFixtureConfigurationDraftCommand({
    projectId: 701,
    existing: null,
    sourceRevision: 3,
    easternArea: {
      id: 702,
      code: 'EST',
      name: 'Eastern',
      plannedStartDate,
      targetCompletionDate: null,
    },
    equipment: [{ id: 703, code: 'window' }],
    sites: [{ id: 704, project_area_id: 702, source_revision: 3, last_seen_import_id: '00000000-0000-0000-0000-000000000018' }],
    admin: { id: 41, email: 'admin@example.test' },
  });

  const missing = build('   ');
  assert.deepEqual(
    { startDate: missing.p_areas[0].startDate, targetCompletionDate: missing.p_areas[0].targetCompletionDate },
    { startDate: null, targetCompletionDate: null },
  );
  assert.equal(build('not-a-date').p_areas[0].startDate, 'not-a-date');
  assert.equal(missing.p_areas[0].code, 'EST');
  assert.equal(missing.p_areas[0].name, 'Eastern');
});

test('unified project reseeding preserves immutable published snapshots', async () => {
  const source = await readFile(new URL('../scripts/seed-staging-e2e.mjs', import.meta.url), 'utf8');
  const fixtureStart = source.indexOf('export async function seedStagingProjectDomain');
  const fixtureEnd = source.indexOf('export async function seedStagingE2E', fixtureStart);
  const fixture = source.slice(fixtureStart, fixtureEnd);

  assert.ok(fixtureStart >= 0 && fixtureEnd > fixtureStart);
  assert.doesNotMatch(fixture, /delete from public\.project_configuration_(?:versions|areas|targets|site_targets)/i);
  assert.match(fixture, /version_number = 1 and status = 'superseded'/i);
  assert.match(fixture, /version_number = 2 and status = 'published'/i);
});

test('command-center cleanup rejects a Production client before its first query', async () => {
  let fromCalls = 0;
  const productionClient = {
    supabaseUrl: 'https://ebpdlfweiojtqwrragzc.supabase.co',
    from() {
      fromCalls += 1;
      throw new Error('Production-like client was queried.');
    },
  };

  await assert.rejects(
    () => stagingSeed.cleanupStagingCommandCenterProjects(productionClient),
    /safety gate rejected/,
  );
  assert.equal(fromCalls, 0);
});

test('command-center cleanup delegates only an exact prefixed project graph', async () => {
  const project = {
    id: 51,
    project_code: 'E2E-COMMAND-CENTER-ORDERING',
    name: '[E2E] Command Center Ordering',
  };
  let fromCalls = 0;
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      fromCalls += 1;
      assert.equal(table, 'projects');
      return {
        select() { return this; },
        like() { return Promise.resolve({ data: [project], error: null }); },
      };
    },
  };

  const result = await stagingSeed.cleanupStagingCommandCenterProjects(client, {
    deleteProjectGraph: async (_client, verifiedProject) => {
      assert.deepEqual(verifiedProject, project);
      return { removedAuditLogCount: 4 };
    },
  });

  assert.equal(fromCalls, 1);
  assert.deepEqual(result, { removedProjectIds: [51], removedAuditLogCount: 4 });
});

test('school import cleanup rejects every project outside the isolated prefix', () => {
  assert.equal(typeof stagingSeed.assertStagingSchoolImportProjectCode, 'function');
  assert.equal(
    stagingSeed.assertStagingSchoolImportProjectCode(stagingSeed.STAGING_PROJECT_CODE),
    stagingSeed.STAGING_PROJECT_CODE,
  );
  assert.throws(
    () => stagingSeed.assertStagingSchoolImportProjectCode('SCHOOL-IMPORT-STAGING'),
    /isolated school-import prefix/,
  );
});

test('school import cleanup rejects a Production client before its first query', async () => {
  let fromCalls = 0;
  const productionClient = {
    supabaseUrl: 'https://ebpdlfweiojtqwrragzc.supabase.co',
    from() {
      fromCalls += 1;
      throw new Error('Production-like client was queried.');
    },
  };

  await assert.rejects(
    () => stagingSeed.cleanupStagingSchoolImportProjects(productionClient),
    /safety gate rejected/,
  );
  assert.equal(fromCalls, 0);
});

test('fixture cleanup SQL executor accepts an injected local database operation without a linked Supabase command', async () => {
  let received = null;
  await stagingSeed.executeStagingFixtureCleanupSql('select 1;', 'fixture cleanup test', {
    executeSql: async (sql, operation) => { received = { sql, operation }; },
  });
  assert.deepEqual(received, { sql: 'select 1;', operation: 'fixture cleanup test' });
});

test('injected production cleanup works without a linked ref while default SQL execution fails closed', async () => {
  const linkedRefPath = new URL('../supabase/.temp/project-ref', import.meta.url);
  const linkedRefDirectory = new URL('../supabase/.temp/', import.meta.url);
  const original = await readFile(linkedRefPath, 'utf8').catch(() => null);
  const cleanupClient = (project) => ({
    supabaseUrl: STAGING_SUPABASE_URL,
    from() {
      const query = {
        select() { return query; },
        eq() { return query; },
        in() { return query; },
        like() { return Promise.resolve({ data: [project], error: null }); },
        then(resolve, reject) {
          return Promise.resolve({ data: [], error: null }).then(resolve, reject);
        },
      };
      return query;
    },
  });
  try {
    await rm(linkedRefPath, { force: true });
    for (const fixture of [
      {
        cleanup: stagingSeed.cleanupStagingSchoolImportProjects,
        project: { id: 81, project_code: 'E2E-SCHOOL-IMPORT-CLEAN-CHECKOUT', name: '[E2E] School clean checkout' },
      },
      {
        cleanup: stagingSeed.cleanupStagingCommandCenterProjects,
        project: { id: 82, project_code: 'E2E-COMMAND-CENTER-CLEAN-CHECKOUT', name: '[E2E] Command clean checkout' },
      },
    ]) {
      const executed = [];
      const result = await fixture.cleanup(cleanupClient(fixture.project), {
        executeSql: async (sql) => { executed.push(sql); },
      });
      assert.deepEqual(result, { removedProjectIds: [fixture.project.id], removedAuditLogCount: 0 });
      assert.equal(executed.length, 1);
    }

    await assert.rejects(
      () => stagingSeed.executeStagingFixtureCleanupSql('select 1;', 'missing ref'),
      /exact linked Staging project ref/,
    );
    await mkdir(linkedRefDirectory, { recursive: true });
    await writeFile(linkedRefPath, 'wrong-project-ref\n');
    await assert.rejects(
      () => stagingSeed.executeStagingFixtureCleanupSql('select 1;', 'wrong ref'),
      /exact linked Staging project ref/,
    );
  } finally {
    if (original === null) await rm(linkedRefPath, { force: true });
    else await writeFile(linkedRefPath, original);
  }
});

test('the Supabase client exposes its configured URL for the runtime cleanup guard', () => {
  const client = stagingSeed.createStagingServiceClient({
    SUPABASE_STAGING_URL: STAGING_SUPABASE_URL,
    SUPABASE_STAGING_SECRET_KEY: 'staging-test-secret',
  });
  assert.equal(client.supabaseUrl, STAGING_SUPABASE_URL);
});

test('modern Staging secret keys use apikey only for PostgREST and Auth Admin', async () => {
  const requests = [];
  const client = stagingSeed.createStagingServiceClient({
    SUPABASE_STAGING_URL: STAGING_SUPABASE_URL,
    SUPABASE_STAGING_SECRET_KEY: 'sb_secret_staging_test',
  }, {
    fetchImpl: async (input, init = {}) => {
      requests.push({ url: String(input), headers: new Headers(init.headers) });
      if (String(input).includes('/auth/v1/admin/users')) {
        return Response.json({ users: [], aud: 'authenticated' });
      }
      return Response.json([]);
    },
  });

  await client.from('users').select('id').limit(1);
  await client.auth.admin.listUsers({ page: 1, perPage: 1 });

  assert.equal(requests.length, 2);
  for (const request of requests) {
    assert.equal(request.headers.get('apikey'), 'sb_secret_staging_test');
    assert.equal(request.headers.get('authorization'), null);
  }
});

test('legacy Staging service-role JWT keeps compatibility without widening modern secret transport', async () => {
  const legacyKey = 'eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.signature';
  let headers;
  const client = stagingSeed.createStagingServiceClient({
    SUPABASE_STAGING_URL: STAGING_SUPABASE_URL,
    SUPABASE_STAGING_SECRET_KEY: legacyKey,
  }, {
    fetchImpl: async (_input, init = {}) => {
      headers = new Headers(init.headers);
      return Response.json([]);
    },
  });

  await client.from('users').select('id').limit(1);

  assert.equal(headers.get('apikey'), legacyKey);
  assert.equal(headers.get('authorization'), `Bearer ${legacyKey}`);
});

test('operational Supabase scripts do not manually place service keys in Bearer headers', async () => {
  const sources = await Promise.all([
    '../scripts/seed-staging-e2e.mjs',
    '../scripts/cleanup-completed-zamil-orders.mjs',
  ].map((relativePath) => readFile(new URL(relativePath, import.meta.url), 'utf8')));

  for (const source of sources) {
    assert.doesNotMatch(
      source,
      /(?:Authorization|authorization)\s*:\s*`Bearer \$\{(?:secretKey|serviceKey)\}`/,
    );
  }
});

test('school import cleanup delegates the exact audit rows and complete project graph to one transaction', async () => {
  const project = {
    id: 41,
    project_code: 'E2E-SCHOOL-IMPORT-ORDERING',
    name: '[E2E] School Import Ordering',
  };
  let fromCalls = 0;
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      fromCalls += 1;
      assert.equal(table, 'projects');
      return {
        select() { return this; },
        like() { return Promise.resolve({ data: [project], error: null }); },
      };
    },
  };

  const result = await stagingSeed.cleanupStagingSchoolImportProjects(client, {
    deleteProjectGraph: async (_client, verifiedProject) => {
      assert.deepEqual(verifiedProject, project);
      return { removedAuditLogCount: 2 };
    },
  });

  assert.equal(fromCalls, 1, 'service client must only read the isolated project list');
  assert.deepEqual(result, { removedProjectIds: [41], removedAuditLogCount: 2 });
});

test('project fixture cleanup removes project-owned equipment catalogs before deleting projects', async () => {
  const source = await readFile(new URL('../scripts/seed-staging-e2e.mjs', import.meta.url), 'utf8');
  const catalogDeletes = source.match(/delete from public\.project_equipment_types where project_id/g) || [];
  assert.equal(catalogDeletes.length, 2);
});

test('fixture cleanup removes every project-owned dependent before sites, areas, equipment, imports, and project identity', async () => {
  const source = await readFile(new URL('../scripts/seed-staging-e2e.mjs', import.meta.url), 'utf8');
  const schoolCleanup = source.slice(
    source.indexOf('async function deleteVerifiedStagingProjectGraph'),
    source.indexOf('async function deleteVerifiedStagingCommandCenterProjectGraph'),
  );
  const commandCleanup = source.slice(
    source.indexOf('async function deleteVerifiedStagingCommandCenterProjectGraph'),
    source.indexOf('export async function cleanupStagingCommandCenterProjects'),
  );
  const requiredDeletes = [
    'customer_interactions', 'customer_follow_ups', 'customer_feedback', 'project_site_coordination',
    'project_execution_evidence', 'project_site_equipment_executions', 'project_execution_events',
    'project_site_executions', 'project_execution_team_members', 'project_execution_teams',
    'project_change_requests', 'project_configuration_site_targets', 'project_configuration_targets',
    'project_configuration_areas', 'project_configuration_versions', 'project_customer_access',
    'project_uploader_access', 'project_command_receipts', 'project_area_plan_items',
    'project_plan_versions', 'project_planning_profiles', 'project_site_equipment_targets',
    'project_sites', 'project_site_imports',
    'project_equipment_types', 'project_area_targets', 'project_area_cities', 'project_areas',
    'project_workspace_creation_receipts',
  ];
  for (const table of requiredDeletes) {
    const pattern = new RegExp(`delete from public\\.${table} where project_id`);
    assert.match(schoolCleanup, pattern, `school-import cleanup: ${table}`);
    assert.match(commandCleanup, pattern, `command-center cleanup: ${table}`);
  }
  for (const table of ['project_site_import_issues', 'project_site_import_rows']) {
    const pattern = new RegExp(`delete from public\\.${table}\\s+where import_id in`);
    assert.match(schoolCleanup, pattern, `school-import cleanup: ${table}`);
    assert.match(commandCleanup, pattern, `command-center cleanup: ${table}`);
  }
  assert.ok(schoolCleanup.indexOf('delete from public.project_configuration_site_targets') < schoolCleanup.indexOf('delete from public.project_sites'));
  assert.ok(schoolCleanup.indexOf('delete from public.project_site_coordination') < schoolCleanup.indexOf('delete from public.project_sites'));
  assert.ok(schoolCleanup.indexOf('delete from public.project_area_cities') < schoolCleanup.indexOf('delete from public.project_areas'));
});

test('school import cleanup can retry safely after an atomic transaction failure', async () => {
  const project = {
    id: 42,
    project_code: 'E2E-SCHOOL-IMPORT-RETRY',
    name: '[E2E] School Import Retry',
  };
  let failedOnce = false;
  let cleanupCalls = 0;
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      assert.equal(table, 'projects');
      return {
        select() { return this; },
        like() { return Promise.resolve({ data: [project], error: null }); },
      };
    },
  };
  const deleteProjectGraph = async () => {
    cleanupCalls += 1;
    if (!failedOnce) {
      failedOnce = true;
      throw new Error('synthetic transaction failure');
    }
    return { removedAuditLogCount: 2 };
  };

  await assert.rejects(
    () => stagingSeed.cleanupStagingSchoolImportProjects(client, { deleteProjectGraph }),
    /synthetic transaction failure/,
  );
  const retried = await stagingSeed.cleanupStagingSchoolImportProjects(client, {
    deleteProjectGraph,
  });

  assert.equal(cleanupCalls, 2);
  assert.deepEqual(retried, { removedProjectIds: [42], removedAuditLogCount: 2 });
});

test('an explicit E2E env file replaces repository-local env candidates', () => {
  assert.equal(typeof stagingSeed.resolveStagingE2EEnvFiles, 'function');
  assert.deepEqual(
    stagingSeed.resolveStagingE2EEnvFiles(
      { E2E_ENV_FILE: '/home/bob/rentit/.env.e2e' },
      '/tmp/staging-worktree',
    ),
    ['/home/bob/rentit/.env.e2e'],
  );
});

test('seed safety gate accepts only the exact Staging Supabase origin', () => {
  assert.equal(assertStagingTarget(STAGING_SUPABASE_URL), STAGING_SUPABASE_URL);
  assert.throws(() => assertStagingTarget('https://ebpdlfweiojtqwrragzc.supabase.co'), /safety gate rejected/);
  assert.throws(() => assertStagingTarget('https://vujcasxqmzltfmstijwu.supabase.co.evil.example'), /safety gate rejected/);
});

test('seed plan uses the exact configured password for every account', () => {
  assert.equal(STAGING_LIFECYCLE_EMAIL, 'e2e.lifecycle@staging.trkeebpro.app');
  assert.equal(
    STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
    'e2e.technician-lifecycle@staging.trkeebpro.app',
  );
  const accounts = buildSeedAccounts(seedEnv);
  assert.deepEqual(accounts.map(({ key, role }) => ({ key, role })), [
    { key: 'admin', role: 'admin' },
    { key: 'operationsManager', role: 'operations_manager' },
    { key: 'customerService', role: 'customer_service' },
    { key: 'accountant', role: 'accountant' },
    { key: 'accountant2', role: 'accountant' },
    { key: 'excelUploader', role: 'excel_uploader' },
    { key: 'technicianManager', role: 'technician' },
    { key: 'technician', role: 'technician' },
    { key: 'customer', role: 'customer' },
  ]);
  assert.equal(new Set(accounts.map((account) => account.email)).size, 9);
  assert.equal(accounts.find((account) => account.key === 'admin').authMode, undefined);
  assert.deepEqual(accounts.find((account) => account.key === 'operationsManager').workspaceRoles, ['operations_manager']);
  assert.deepEqual(accounts.find((account) => account.key === 'customerService').workspaceRoles, ['customer_service']);
  assert.deepEqual(accounts.find((account) => account.key === 'excelUploader').workspaceRoles, ['excel_uploader']);
  const technician = accounts.find((account) => account.key === 'technician');
  const technicianManager = accounts.find((account) => account.key === 'technicianManager');
  assert.equal(technicianManager.technician.team_role, 'manager');
  assert.equal(technicianManager.technician.manager_technician_id, null);
  assert.deepEqual(technicianManager.technician.coverage_json, ['Riyadh']);
  assert.equal(technician.technician.excel_technician_code, 'E2E-TECH');
  assert.equal(technician.technician.team_role, 'member');
  assert.equal(accounts.every((account) => account.password === seedEnv.E2E_PASSWORD), true);
  assert.equal(buildStagingAuthPassword('test-value'), 'test-value');
});

test('dry run does not require or expose a service key', async () => {
  const result = await seedStagingE2E({ env: seedEnv, dryRun: true });
  assert.equal(result.ok, true);
  assert.equal(result.dryRun, true);
  assert.equal(JSON.stringify(result).includes('password'), false);
  assert.equal(JSON.stringify(result).includes('email'), false);
  assert.deepEqual(result.project, {
    projectCode: 'E2E-SCHOOL-IMPORT-STAGING',
    areaCode: 'E2E-RYD',
    windowUnitCount: 2,
    splitUnitCount: 1,
  });
  assert.deepEqual(result.commandCenterProject, {
    projectCode: 'E2E-COMMAND-CENTER-STAGING',
    areaCodes: ['E2E-CMD-RYD', 'E2E-CMD-JED'],
    windowUnitCount: 21,
    splitUnitCount: 12,
  });
  assert.deepEqual(result.geographyFixtures, {
    nationalProjectCode: 'E2E-GEOGRAPHY-NATIONAL-STAGING',
    easternProjectCode: 'E2E-GEOGRAPHY-EASTERN-STAGING',
    easternAreaCode: 'EST',
    easternCityCodes: ['abqaiq', 'ahsa', 'dammam', 'jubail', 'khafji', 'khobar', 'qatif', 'ras_tanura'],
    canceledWesternAreaCodes: ['JED', 'TIF', 'MED', 'YNB', 'MAH', 'ULA', 'MKK', 'QNF', 'LTH'],
    registrySummary: { uniqueSchoolCount: 2, windowSchoolCount: 1, windowDeviceCount: 2, splitSchoolCount: 2, splitDeviceCount: 4 },
  });
  assert.deepEqual(result.operationsOrder, {
    requestNumber: stagingSeed.STAGING_OPERATIONS_ORDER_REFERENCE,
    phone: stagingSeed.STAGING_OPERATIONS_ORDER_PHONE,
  });
});

test('account-only dry run selects customer service without project fixtures', async () => {
  const result = await seedStagingE2E({
    env: seedEnv,
    dryRun: true,
    accountKeys: ['customerService'],
  });
  assert.equal(result.ok, true);
  assert.equal(result.accountOnly, true);
  assert.deepEqual(result.accounts, [{ key: 'customerService', role: 'customer_service' }]);
  assert.equal('project' in result, false);
  assert.equal('commandCenterProject' in result, false);
  assert.equal('operationsOrder' in result, false);
  await assert.rejects(
    () => seedStagingE2E({ env: seedEnv, dryRun: true, accountKeys: ['unknown'] }),
    /not supported/,
  );
});

function createRecordingSeedClient({ updateRows = [{ id: 11 }] } = {}) {
  const writes = [];
  const reads = [];
  const authWrites = [];
  const usersByEmail = new Map();
  let nextUserId = 100;
  const chain = (table) => {
    const state = { table, op: 'select', filters: {}, payload: null };
    const result = () => {
      if (state.op !== 'select') writes.push({ table, op: state.op, filters: { ...state.filters }, payload: state.payload });
      else reads.push({ table, filters: { ...state.filters } });
      if (table === 'users' && state.op === 'upsert') {
        const id = usersByEmail.get(state.payload.email) || nextUserId++;
        usersByEmail.set(state.payload.email, id);
        return { data: { id, email: state.payload.email, role: state.payload.role, status: 'active' }, error: null };
      }
      if (table === 'technicians' && state.op === 'select') return { data: { id: 10 }, error: null };
      if (table === 'technicians' && state.op === 'update') return { data: updateRows, error: null };
      return { data: null, error: null };
    };
    const builder = {
      select() { return builder; },
      eq(column, value) { state.filters[column] = value; return builder; },
      in(column, values) { state.filters[column] = [...values]; return builder; },
      like(column, pattern) { state.filters[column] = pattern; return builder; },
      single() { return Promise.resolve(result()); },
      upsert(payload) { state.op = 'upsert'; state.payload = payload; return builder; },
      insert(payload) { state.op = 'insert'; state.payload = payload; return builder; },
      delete() { state.op = 'delete'; return builder; },
      update(payload) { state.op = 'update'; state.payload = payload; return builder; },
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    };
    return builder;
  };
  const client = {
    from: chain,
    rpc: async (name) => { writes.push({ table: `rpc:${name}`, op: 'rpc' }); return { data: null, error: null }; },
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: [] }, error: null }),
        createUser: async (attributes) => {
          authWrites.push(attributes.email);
          return { data: { user: { id: `auth-${authWrites.length}` } }, error: null };
        },
        updateUserById: async () => { throw new Error('unexpected auth update'); },
        deleteUser: async () => { throw new Error('unexpected auth delete'); },
      },
    },
  };
  return { client, writes, reads, authWrites };
}

test('account-only technician pair links the member and writes nothing else', async () => {
  const { client, writes, authWrites } = createRecordingSeedClient();
  const result = await seedStagingE2E({
    env: seedEnv,
    accountKeys: ['technicianManager', 'technician'],
    client,
  });
  assert.equal(result.accountOnly, true);
  assert.deepEqual(result.accounts.map(({ key }) => key), ['technicianManager', 'technician']);
  assert.deepEqual(result.teamLink, { linked: true, managerKey: 'technicianManager', memberKey: 'technician' });
  assert.deepEqual(authWrites, [
    'e2e.technician-manager@staging.trkeebpro.app',
    'e2e.technician@staging.trkeebpro.app',
  ]);
  assert.deepEqual([...new Set(writes.map(({ table }) => table))].sort(), ['technicians', 'user_workspace_roles', 'users']);
  const userIds = writes.filter(({ table }) => table === 'users').map(({ payload }) => payload.email);
  assert.deepEqual(userIds, authWrites);
  for (const write of writes.filter(({ table }) => table === 'user_workspace_roles')) {
    assert.equal([100, 101].includes(write.filters.user_id ?? write.payload?.[0]?.user_id), true);
  }
  const link = writes.filter(({ table, op }) => table === 'technicians' && op === 'update');
  assert.deepEqual(link, [{
    table: 'technicians',
    op: 'update',
    filters: { user_id: 101 },
    payload: { manager_technician_id: 10, team_role: 'member' },
  }]);
});

test('account-only selection without both technician accounts does not touch a team link', async () => {
  const { client, writes } = createRecordingSeedClient();
  const result = await seedStagingE2E({ env: seedEnv, accountKeys: ['technician'], client });
  assert.equal('teamLink' in result, false);
  assert.equal(writes.some(({ table, op }) => table === 'technicians' && op === 'update'), false);
});

test('account-only technician pair fails when the link does not match exactly one member', async () => {
  const { client } = createRecordingSeedClient({ updateRows: [] });
  await assert.rejects(
    () => seedStagingE2E({ env: seedEnv, accountKeys: ['technicianManager', 'technician'], client }),
    /did not update exactly one/,
  );
});

test('account-only selection rejects a non-deterministic email before any write', async () => {
  const { client, writes, authWrites } = createRecordingSeedClient();
  await assert.rejects(
    () => seedStagingE2E({
      env: { ...seedEnv, E2E_TECHNICIAN_EMAIL: 'real.person@example.com' },
      accountKeys: ['technicianManager', 'technician'],
      client,
    }),
    /deterministic Staging E2E email/,
  );
  await assert.rejects(
    () => seedStagingE2E({
      env: { ...seedEnv, E2E_TECHNICIAN_EMAIL: 'real.person@example.com' },
      accountKeys: ['technician'],
      dryRun: true,
    }),
    /deterministic Staging E2E email/,
  );
  assert.deepEqual(writes, []);
  assert.deepEqual(authWrites, []);
});

function assignmentPolicyClient({ existing = null, members = [], limits = null, saved = { outcome: 'saved' } } = {}) {
  const calls = [];
  const rows = {
    assignment_area_policies: existing,
    assignment_area_managers: members,
    assignment_manager_limits: limits,
    assignment_policy_state: { version: 7 },
  };
  return {
    calls,
    supabaseUrl: STAGING_SUPABASE_URL,
    rpc(name, args) { calls.push(['rpc', name, args]); return Promise.resolve({ data: saved, error: null }); },
    from(table) {
      assert.ok(Object.hasOwn(rows, table), `unexpected table ${table}`);
      const result = { data: rows[table], error: null };
      const builder = {
        select(columns) { calls.push([table, 'select', columns]); return builder; },
        eq(column, value) { calls.push([table, 'eq', column, value]); return builder; },
        maybeSingle() { return Promise.resolve(result); },
        single() { return Promise.resolve(result); },
        then(resolve, reject) { return Promise.resolve(result).then(resolve, reject); },
      };
      return builder;
    },
  };
}

test('E2E assignment policy is saved through the audited RPC for the E2E manager only', async () => {
  const client = assignmentPolicyClient();
  const result = await stagingSeed.seedStagingAssignmentPolicy(client, 10, 21);
  assert.deepEqual(result, { policyKey: 'e2e-staging-riyadh', outcome: 'saved' });
  const rpc = client.calls.filter(([kind]) => kind === 'rpc');
  assert.equal(rpc.length, 1);
  const [, name, args] = rpc[0];
  assert.equal(name, 'save_assignment_area_policy');
  assert.equal(args.p_expected_version, 7);
  assert.equal(args.p_actor_user_id, 10);
  assert.deepEqual(args.p_policy, stagingSeed.STAGING_E2E_ASSIGNMENT_POLICY);
  assert.equal(args.p_policy.district_key, 'E2E Riyadh');
  assert.equal(args.p_policy.enabled, true);
  assert.deepEqual(args.p_managers.map((m) => [m.manager_id, m.enabled]), [[21, true]]);
  assert.deepEqual(args.p_manager_limits.map((l) => l.manager_id), [21]);
  assert.ok(client.calls.some(([table, op, column, value]) =>
    table === 'assignment_manager_limits' && op === 'eq' && column === 'manager_id' && value === 21));
});

test('E2E assignment policy is left alone when it already matches', async () => {
  const client = assignmentPolicyClient({
    existing: { ...stagingSeed.STAGING_E2E_ASSIGNMENT_POLICY },
    members: [{ manager_id: 21, enabled: true, daily_orders: 100, daily_devices: 1000, priority: 0 }],
    limits: { daily_orders: 100, daily_devices: 1000 },
  });
  const result = await stagingSeed.seedStagingAssignmentPolicy(client, 10, 21);
  assert.deepEqual(result, { policyKey: 'e2e-staging-riyadh', outcome: 'unchanged' });
  assert.equal(client.calls.some(([kind]) => kind === 'rpc'), false);
});

test('E2E assignment policy fails loudly on a version conflict or missing identities', async () => {
  await assert.rejects(
    stagingSeed.seedStagingAssignmentPolicy(assignmentPolicyClient({ saved: { outcome: 'conflict', version: 8 } }), 10, 21),
    /was not saved: conflict/,
  );
  await assert.rejects(stagingSeed.seedStagingAssignmentPolicy(assignmentPolicyClient(), undefined, 21), /E2E admin/);
  await assert.rejects(stagingSeed.seedStagingAssignmentPolicy(assignmentPolicyClient(), 10, 0), /technician manager/);
});

function retiredDomainClient({ users = [], authUsers = [] } = {}) {
  const writes = [];
  const authUpdates = [];
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      assert.equal(table, 'users');
      const state = { op: 'select', filters: {}, payload: null };
      const rows = () => users.filter((row) => {
        if (state.filters.in) return state.filters.in.includes(row.email);
        if (state.filters.like) return row.email.endsWith(state.filters.like.replace('e2e.%', ''));
        return true;
      });
      const builder = {
        select() { return builder; },
        in(column, values) { state.filters.in = values; return builder; },
        like(column, pattern) { state.filters.like = pattern; return builder; },
        update(payload) { state.op = 'update'; state.payload = payload; return builder; },
        eq(column, value) { (state.filters.eq ||= []).push([column, value]); return builder; },
        then(resolve, reject) {
          if (state.op === 'update') writes.push({ payload: state.payload, eq: state.filters.eq });
          return Promise.resolve({ data: state.op === 'select' ? rows() : null, error: null }).then(resolve, reject);
        },
      };
      return builder;
    },
    auth: {
      admin: {
        listUsers: async () => ({ data: { users: authUsers }, error: null }),
        updateUserById: async (id, attributes) => { authUpdates.push([id, attributes]); return { data: { user: { id } }, error: null }; },
      },
    },
  };
  return { client, writes, authUpdates };
}

test('retired-domain mapping only covers deterministic E2E addresses', () => {
  assert.equal(stagingSeed.retiredStagingE2EEmail('e2e.admin@staging.trkeebpro.app'), 'e2e.admin@staging.kumeelalnahab.com');
  assert.equal(stagingSeed.retiredStagingE2EEmail('E2E.Technician-Manager@staging.trkeebpro.app'), 'e2e.technician-manager@staging.kumeelalnahab.com');
  assert.equal(stagingSeed.retiredStagingE2EEmail('ops@trkeebpro.app'), null);
  assert.equal(stagingSeed.retiredStagingE2EEmail('e2e.admin@staging.kumeelalnahab.com'), null);
});

test('an E2E account on the retired domain is renamed in place and unbanned', async () => {
  const { client, writes, authUpdates } = retiredDomainClient({
    users: [{ id: 5, email: 'e2e.admin@staging.kumeelalnahab.com' }],
    authUsers: [{ id: 'auth-5', email: 'e2e.admin@staging.kumeelalnahab.com' }],
  });
  const result = await stagingSeed.moveRetiredDomainAccount(client, { key: 'admin', email: 'e2e.admin@staging.trkeebpro.app' });
  assert.deepEqual(result, { key: 'admin', outcome: 'moved' });
  assert.deepEqual(authUpdates, [['auth-5', { email: 'e2e.admin@staging.trkeebpro.app', email_confirm: true, ban_duration: 'none' }]]);
  assert.deepEqual(writes, [{
    payload: { email: 'e2e.admin@staging.trkeebpro.app' },
    eq: [['id', 5], ['email', 'e2e.admin@staging.kumeelalnahab.com']],
  }]);
});

test('the rename is a no-op once moved or when both addresses exist', async () => {
  const moved = retiredDomainClient({ users: [{ id: 5, email: 'e2e.admin@staging.trkeebpro.app' }] });
  assert.equal((await stagingSeed.moveRetiredDomainAccount(moved.client, { key: 'admin', email: 'e2e.admin@staging.trkeebpro.app' })).outcome, 'already_moved');
  const both = retiredDomainClient({ users: [
    { id: 5, email: 'e2e.admin@staging.trkeebpro.app' },
    { id: 6, email: 'e2e.admin@staging.kumeelalnahab.com' },
  ] });
  assert.equal((await stagingSeed.moveRetiredDomainAccount(both.client, { key: 'admin', email: 'e2e.admin@staging.trkeebpro.app' })).outcome, 'both_exist');
  assert.deepEqual([...moved.writes, ...both.writes, ...moved.authUpdates, ...both.authUpdates], []);
});

test('leftover retired-domain E2E accounts are disabled and their identities banned', async () => {
  const { client, writes, authUpdates } = retiredDomainClient({
    users: [
      { id: 6, email: 'e2e.lifecycle@staging.kumeelalnahab.com', auth_user_id: 'auth-6' },
      { id: 7, email: 'e2e.x.y@staging.kumeelalnahab.com', auth_user_id: 'auth-7' },
    ],
    authUsers: [
      { id: 'auth-6', email: 'e2e.lifecycle@staging.kumeelalnahab.com' },
      { id: 'auth-9', email: 'e2e.rotation@staging.kumeelalnahab.com' },
      { id: 'auth-10', email: 'e2e.admin@staging.trkeebpro.app' },
    ],
  });
  const disabled = await stagingSeed.disableRetiredDomainAccounts(client);
  assert.deepEqual(disabled, ['e2e.lifecycle@staging.kumeelalnahab.com', 'e2e.rotation@staging.kumeelalnahab.com']);
  assert.deepEqual(authUpdates.map(([id]) => id), ['auth-6', 'auth-9']);
  assert.ok(authUpdates.every(([, attributes]) => attributes.ban_duration === '876000h'));
  assert.deepEqual(writes, [{ payload: { status: 'inactive' }, eq: [['id', 6], ['email', 'e2e.lifecycle@staging.kumeelalnahab.com']] }]);
});

test('seed accounts include [E2E] accountants on the Staging domain', () => {
  const env = { E2E_STAGING_PASSWORD: 'x'.repeat(24) };
  const accounts = buildSeedAccounts(env);
  for (const key of ['accountant', 'accountant2']) {
    const account = accounts.find((a) => a.key === key);
    assert.equal(account.role, 'accountant');
    assert.deepEqual(account.workspaceRoles, ['accountant']);
    assert.match(account.email, /@staging\.trkeebpro\.app$/);
    assert.match(account.name, /^\[E2E\]/);
  }
  const creds = stagingSeed.stagingAccountantCredentials(env);
  assert.equal(creds.email, 'e2e.accountant@staging.trkeebpro.app');
  assert.equal(creds.password, accounts.find((a) => a.key === 'accountant').password);
  assert.equal(stagingSeed.stagingAccountant2Credentials(env).email, 'e2e.accountant2@staging.trkeebpro.app');
});

function awFakeClient({ orders = {}, catalogItems = [], companies = [] } = {}) {
  const calls = { inserts: [], updates: [], deletes: 0, rpc: [] };
  let nextId = 900;
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from() {
      let requestNumber = null;
      let eqId = null;
      let isUpdate = false;
      const q = {
        select() { return q; },
        eq(column, v) { if (column === 'id') eqId = v; else requestNumber = v; return q; },
        order() { return q; },
        limit: async () => ({ data: orders[requestNumber] ? [orders[requestNumber]] : [], error: null }),
        insert(row) { calls.inserts.push(row); return q; },
        update(row) { isUpdate = true; calls.updates.push({ ...row, __id: undefined }); calls.updateIds = [...(calls.updateIds || []), null]; return q; },
        delete() { calls.deletes += 1; return q; },
        single: async () => ({ data: { id: nextId++ }, error: null }),
        then(resolve) { if (isUpdate) calls.updateIds[calls.updateIds.length - 1] = eqId; resolve({ data: null, error: null }); },
      };
      return q;
    },
    rpc: async (name, args) => {
      calls.rpc.push({ name, args });
      if (name === 'read_additional_work_catalog') return { data: { catalogVersion: 3, items: catalogItems }, error: null };
      if (name === 'fin_read_customer_accounts') return { data: { items: companies }, error: null };
      if (name === 'apply_manual_order_assignment') return { data: { outcome: 'updated' }, error: null };
      return { data: {}, error: null };
    },
  };
  return { client, calls };
}

const awIds = { adminUserId: '1', accountantUserId: '2', technicianManagerId: '5' };
const awExisting = (extra = {}) => ({ id: 77, status: 'scheduled', technician_id: 5, ...extra });

test('AW fixtures reuse an existing order without insert or delete and keep it eligible', async () => {
  const { client, calls } = awFakeClient({ orders: { 'E2E-AW-INDIVIDUAL': awExisting() }, catalogItems: [{ code: 'e2e_aw_item', status: 'active' }], companies: [{ id: 1 }] });
  const result = await stagingSeed.seedStagingAwFixtures(client, awIds);
  assert.equal(result.orders.individual, 77);
  assert.equal(calls.inserts.filter((r) => r.request_number === 'E2E-AW-INDIVIDUAL').length, 0);
  assert.equal(calls.deletes, 0);
  assert.equal(calls.updates.length, 0);
});

test('AW fixtures insert new orders as scheduled and assign them to the manager', async () => {
  const { client, calls } = awFakeClient({ catalogItems: [{ code: 'e2e_aw_item', status: 'active' }], companies: [{ id: 1 }] });
  await stagingSeed.seedStagingAwFixtures(client, awIds);
  assert.equal(calls.inserts.length, 4);
  assert.ok(calls.inserts.every((r) => r.status === 'scheduled'));
  const assigns = calls.rpc.filter((c) => c.name === 'apply_manual_order_assignment');
  assert.equal(assigns.length, 4);
  assert.ok(assigns.every((c) => c.args.p_technician_id === 5));
  assert.equal(calls.deletes, 0);
});

test('AW fixtures reset a drifted order status to scheduled on reuse', async () => {
  const { client, calls } = awFakeClient({ orders: { 'E2E-AW-CANCEL': awExisting({ id: 78, status: 'pending' }) }, catalogItems: [{ code: 'e2e_aw_item', status: 'active' }], companies: [{ id: 1 }] });
  await stagingSeed.seedStagingAwFixtures(client, awIds);
  assert.deepEqual(calls.updates.map(({ __id, ...row }) => row), [{ status: 'scheduled' }]);
  assert.deepEqual(calls.updateIds, [78]);
  assert.equal(calls.deletes, 0);
});

test('AW catalog item and company account are created only when absent', async () => {
  const absent = awFakeClient({});
  await stagingSeed.seedStagingAwFixtures(absent.client, awIds);
  const save = absent.calls.rpc.find((c) => c.name === 'save_additional_work_catalog');
  assert.equal(save.args.p_actor_user_id, 2);
  assert.equal(save.args.p_items[0].code, 'e2e_aw_item');
  assert.equal(save.args.p_expected_catalog_version, 3);
  assert.ok(absent.calls.rpc.some((c) => c.name === 'fin_save_customer_account'));
  const present = awFakeClient({ catalogItems: [{ code: 'e2e_aw_item', status: 'active' }], companies: [{ id: 1 }] });
  await stagingSeed.seedStagingAwFixtures(present.client, awIds);
  assert.ok(!present.calls.rpc.some((c) => c.name === 'save_additional_work_catalog'));
  assert.ok(!present.calls.rpc.some((c) => c.name === 'fin_save_customer_account'));
});

test('AW fixtures refuse a non-Staging target and never create finance settings', async () => {
  const { client } = awFakeClient({});
  client.supabaseUrl = 'https://ebpdlfweiojtqwrragzc.supabase.co';
  await assert.rejects(() => stagingSeed.seedStagingAwFixtures(client, awIds), /safety gate rejected/);
  const source = await readFile(new URL('../scripts/seed-staging-e2e.mjs', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /finance_settings|supplier_profile/);
});

test('AW fixtures reassign a drifted order passing the current technician as expected', async () => {
  const base = { catalogItems: [{ code: 'e2e_aw_item', status: 'active' }], companies: [{ id: 1 }] };
  const { client, calls } = awFakeClient({ ...base, orders: { 'E2E-AW-DISCOUNT': awExisting({ id: 79, technician_id: 9 }), 'E2E-AW-COMPANY': awExisting({ id: 80, technician_id: null }) } });
  await stagingSeed.seedStagingAwFixtures(client, awIds);
  const assigns = calls.rpc.filter((c) => c.name === 'apply_manual_order_assignment').map((c) => c.args);
  const byOrder = Object.fromEntries(assigns.map((a) => [a.p_order_id, a]));
  assert.equal(byOrder[79].p_expected_technician_id, 9);
  assert.equal(byOrder[79].p_technician_id, 5);
  assert.equal(byOrder[80].p_expected_technician_id, null);
  assert.deepEqual(byOrder[79].p_actor, { id: 1, role: 'admin' });
  // The two fresh orders (individual, cancel) are inserted and assigned with a null expected technician.
  const fresh = assigns.filter((a) => a.p_order_id >= 900);
  assert.equal(fresh.length, 2);
  assert.ok(fresh.every((a) => a.p_expected_technician_id === null && a.p_technician_id === 5));
});

test('AW fixtures fail clearly on an archived reused order', async () => {
  const { client } = awFakeClient({ orders: { 'E2E-AW-INDIVIDUAL': awExisting({ archived_at: '2030-01-01T00:00:00Z' }) } });
  await assert.rejects(() => stagingSeed.seedStagingAwFixtures(client, awIds), /archived and read-only/);
});

test('AW catalog item is re-saved by id when inactive, company is skipped when found by VAT', async () => {
  const { client, calls } = awFakeClient({ catalogItems: [{ id: 41, code: 'e2e_aw_item', status: 'inactive' }] });
  const origRpc = client.rpc;
  client.rpc = async (name, args) => (name === 'fin_read_customer_accounts' && args.p_query === stagingSeed.STAGING_AW_COMPANY_VAT
    ? (calls.rpc.push({ name, args }), { data: { items: [{ id: 3 }] }, error: null }) : origRpc(name, args));
  await stagingSeed.seedStagingAwFixtures(client, awIds);
  const save = calls.rpc.find((c) => c.name === 'save_additional_work_catalog');
  assert.equal(save.args.p_items[0].id, 41);
  assert.equal(save.args.p_items[0].status, 'active');
  assert.ok(!calls.rpc.some((c) => c.name === 'fin_save_customer_account'));
});

function customerPaidClient({ items = [], sources = [], children = [] } = {}) {
  const calls = [];
  return {
    calls,
    supabaseUrl: stagingSeed.STAGING_SUPABASE_URL,
    rpc: async (name, args) => {
      calls.push(['rpc', name, args]);
      return { data: name === 'read_additional_work_catalog' ? { catalogVersion: 7, items } : {}, error: null };
    },
    from(table) {
      const query = { filters: [], op: 'select', payload: null };
      const chain = {
        select: () => chain,
        insert: (payload) => { query.op = 'insert'; query.payload = payload; calls.push(['insert', table, payload]); return chain; },
        eq: (column, value) => { query.filters.push([column, value]); return chain; },
        order: () => chain,
        limit: () => chain,
        single: async () => ({ data: { id: 901 }, error: null }),
        then: (resolve, reject) => {
          const data = query.filters.some(([column]) => column === 'source_service_order_id') ? children : sources;
          return Promise.resolve({ data, error: null }).then(resolve, reject);
        },
      };
      return chain;
    },
  };
}

const seededCpoItems = () => stagingSeed.STAGING_CPO_CATALOG_ITEMS.map((item, index) => ({ ...item, id: index + 1 }));

test('customer-paid fixtures add the two [E2E] catalog items and a delivery-only completed source', async () => {
  const client = customerPaidClient();
  const result = await stagingSeed.seedStagingCustomerPaidFixtures(client, { adminUserId: 1, accountantUserId: 2 });
  const [, , saved] = client.calls.find(([, name]) => name === 'save_additional_work_catalog');
  assert.equal(saved.p_expected_catalog_version, 7);
  assert.deepEqual(saved.p_items.map((item) => [item.code, item.kind, item.acType, item.referenceUnitPrice]),
    [['e2e_cpo_install_split', 'installation', 'split', 150], ['e2e_cpo_bracket', 'extra', null, 40]]);
  // The AW specs take the first [E2E] extra item by sort order; it must stay e2e_aw_item (9999).
  assert.ok(saved.p_items.every((item) => item.sortOrder > 9999 && item.labelAr.startsWith('[E2E]')));
  const [, , source] = client.calls.find(([kind]) => kind === 'insert');
  assert.equal(source.status, 'completed');
  assert.equal(source.closure_policy, 'internal_direct');
  assert.equal(source.source, 'e2e_staging');
  assert.match(source.notes, /^Delivery date: \d{4}-\d{2}-\d{2}\n/);
  // A scheduled or preferred date would count as an installation date and disqualify the source.
  // Both columns default to current_date, so they must be sent as explicit nulls.
  assert.equal(source.scheduled_date, null);
  assert.equal(source.preferred_date, null);
  assert.equal(source.provider_id, undefined);
  assert.equal(result.sourceOrderId, 901);
  assert.equal(result.sourceCreated, true);
});

test('customer-paid fixtures are reused while the source has undelivered units and the items are unchanged', async () => {
  const client = customerPaidClient({
    items: seededCpoItems(),
    sources: [{ id: 55, ac_count: 10 }],
    children: [{ id: 60, status: 'completed' }, { id: 61, status: 'canceled' }],
  });
  const result = await stagingSeed.seedStagingCustomerPaidFixtures(client, { adminUserId: 1, accountantUserId: 2 });
  assert.equal(client.calls.some(([kind, name]) => kind === 'insert' || name === 'save_additional_work_catalog'), false);
  assert.equal(result.sourceOrderId, 55);
  assert.equal(result.sourceCreated, false);
});

test('a used-up customer-paid source is replaced and a drifted item is re-saved by id', async () => {
  const items = seededCpoItems();
  items[1] = { ...items[1], status: 'inactive' };
  const client = customerPaidClient({ items, sources: [{ id: 55, ac_count: 2 }], children: [{ id: 60, status: 'completed' }, { id: 61, status: 'pending' }] });
  const result = await stagingSeed.seedStagingCustomerPaidFixtures(client, { adminUserId: 1, accountantUserId: 2 });
  const [, , saved] = client.calls.find(([, name]) => name === 'save_additional_work_catalog');
  assert.deepEqual(saved.p_items.map((item) => [item.id, item.code, item.status]), [[2, 'e2e_cpo_bracket', 'active']]);
  assert.equal(result.sourceOrderId, 901);
});

test('customer-paid fixtures refuse a non-Staging client before any call', async () => {
  const client = customerPaidClient();
  client.supabaseUrl = 'https://ebpdlfweiojtqwrragzc.supabase.co';
  await assert.rejects(() => stagingSeed.seedStagingCustomerPaidFixtures(client, { adminUserId: 1, accountantUserId: 2 }), /safety gate/);
  assert.equal(client.calls.length, 0);
});
