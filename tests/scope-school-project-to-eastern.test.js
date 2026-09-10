import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  APPROVED_EASTERN_CITY_CODES,
  EASTERN_AREA_CODE,
  EXPECTED_PROJECT_CODE,
  PRODUCTION_REF,
  STAGING_REF,
  WESTERN_AREA_CODES,
  buildEasternAreaProvisionPlan,
  buildConversionPlan,
  executeEasternScopeConversion,
  parseEasternScopeArgs,
  resolveTargetEnvironment,
  sanitizeConversionSummary,
} from '../scripts/scope-school-project-to-eastern.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const baseEnv = {
  SUPABASE_STAGING_URL: `https://${STAGING_REF}.supabase.co`,
  SUPABASE_STAGING_SECRET_KEY: 'sb_secret_test_only',
  SCHOOL_AC_2026_EXPECTED_PROJECT_ID: '41',
  SCHOOL_AC_2026_EXPECTED_GEOGRAPHY_VERSION: '7',
  SCHOOL_AC_2026_EXPECTED_CATALOG_VERSION: '9',
  SCHOOL_AC_2026_EXPECTED_CONFIGURATION_VERSION: '3',
  SCHOOL_AC_2026_CONVERSION_ACTOR_USER_ID: '88',
};

function snapshot(overrides = {}) {
  return {
    project: {
      id: 41,
      project_code: EXPECTED_PROJECT_CODE,
      geography_version: 7,
      configuration_catalog_version: 9,
    },
    configuration: { id: 13, version: 3 },
    areas: [
      { id: 1, code: EASTERN_AREA_CODE, name: 'Eastern', status: 'planned', allocated_team_count: 1, sort_order: 1 },
      ...WESTERN_AREA_CODES.map((code, index) => ({ id: index + 2, code, name: code, status: 'planned', allocated_team_count: 1, sort_order: index + 2 })),
    ],
    equipmentTypes: [
      { id: 2, code: 'window', name_ar: 'Window', name_en: 'Window', unit_name: 'unit', status: 'active', sort_order: 1 },
    ],
    cities: APPROVED_EASTERN_CITY_CODES.map((code, index) => ({ code, region_code: 'eastern', is_active: true, sort_order: index + 1 })),
    ...overrides,
  };
}

function legacySnapshot({ includeEastern = true, easternOverrides = {}, ...overrides } = {}) {
  const legacyCodes = ['JED', 'TAI', 'MED', 'YNB', 'MHD', 'ULA', 'MAK', 'QNF', 'LTH'];
  return snapshot({
    areas: [
      ...(includeEastern ? [{ id: 1, code: EASTERN_AREA_CODE, name: 'المنطقة الشرقية', status: 'planned', allocated_team_count: 0, sort_order: 10, ...easternOverrides }] : []),
      ...legacyCodes.map((code, index) => ({ id: index + 2, code, name: code, status: 'planned', allocated_team_count: 1, sort_order: index + 1 })),
    ],
    ...overrides,
  });
}

describe('Eastern project conversion guards', () => {
  it('accepts every supported alias combination and rejects missing semantic groups before RPC', async () => {
    for (const taif of ['TAI', 'TIF']) for (const mahd of ['MHD', 'MAH']) for (const makkah of ['MAK', 'MKK']) {
      const state = legacySnapshot();
      const aliases = { TAI: taif, MHD: mahd, MAK: makkah };
      state.areas = state.areas.map((area) => ({ ...area, code: aliases[area.code] || area.code }));
      const plan = buildConversionPlan(state, baseEnv);
      assert.deepEqual(plan.actualWesternAreaCodes, ['JED', taif, 'MED', 'YNB', mahd, 'ULA', makkah, 'QNF', 'LTH']);
    }
    for (let missing = 1; missing <= 9; missing += 1) {
      const state = legacySnapshot();
      state.areas.splice(missing, 1);
      const calls = [];
      await assert.rejects(executeEasternScopeConversion({ target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true }, {
        env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => state, rpc: async (...args) => calls.push(args),
      }), /exactly one western/i);
      assert.equal(calls.length, 0);
    }
  });
  it('rejects duplicate identities, duplicate semantic codes, and unexpected areas', () => {
    for (const extra of [
      { ...legacySnapshot().areas[1], id: 99 },
      { ...legacySnapshot().areas[1], id: 99, code: 'OTHER' },
    ]) {
      assert.throws(() => buildConversionPlan(legacySnapshot({ areas: [...legacySnapshot().areas, extra] }), baseEnv), /exact|duplicate/i);
    }
    const duplicatedIds = legacySnapshot();
    duplicatedIds.areas[1].id = duplicatedIds.areas[0].id;
    assert.throws(() => buildEasternAreaProvisionPlan(duplicatedIds, baseEnv), /identity|duplicate/i);
  });

  it('provisions a missing EST first and keeps its fingerprint stable after provisioning-only interruption', async () => {
    let state = legacySnapshot({ includeEastern: false });
    const calls = [];
    const deps = {
      env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => state,
      rpc: async (name, payload) => {
        calls.push([name, payload]);
        if (name === 'provision_project_eastern_area') state = legacySnapshot();
        if (name === 'save_project_configuration_catalog') throw new Error('stop after provisioning');
      },
    };
    for (let attempt = 0; attempt < 2; attempt += 1) {
      await assert.rejects(executeEasternScopeConversion({ target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true }, deps), /stop after provisioning/);
    }
    assert.equal(calls[0][0], 'provision_project_eastern_area');
    assert.deepEqual(calls[0][1], calls[2][1]);
    assert.deepEqual(calls[1][1], calls[3][1]);
    const eastern = calls[1][1].p_areas.find((area) => area.code === 'EST');
    assert.equal(eastern.startDate, null);
    assert.equal(eastern.targetCompletionDate, null);
  });

  it('stops after provisioning failure without any catalog or geography call', async () => {
    const calls = [];
    await assert.rejects(executeEasternScopeConversion({ target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true }, {
      env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => legacySnapshot({ includeEastern: false }),
      rpc: async (name) => { calls.push(name); throw new Error('provision failed'); },
    }), /provision failed/);
    assert.deepEqual(calls, ['provision_project_eastern_area']);
  });

  it('refuses unknown targets and wrong project codes while leaving every target dry-run-first', () => {
    assert.throws(() => parseEasternScopeArgs(['--target', 'preview', '--project-code', EXPECTED_PROJECT_CODE]), /target/i);
    assert.throws(() => parseEasternScopeArgs(['--target', 'staging', '--project-code', 'OTHER']), /project code/i);
    assert.deepEqual(parseEasternScopeArgs(['--target', 'staging', '--project-code', EXPECTED_PROJECT_CODE]), {
      target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: false,
    });
    assert.deepEqual(parseEasternScopeArgs(['--target', 'production', '--project-code', EXPECTED_PROJECT_CODE]), {
      target: 'production', projectCode: EXPECTED_PROJECT_CODE, apply: false,
    });
  });

  it('rejects malformed or cross-target Supabase URLs without exposing credential values', () => {
    assert.throws(
      () => resolveTargetEnvironment('staging', { ...baseEnv, SUPABASE_STAGING_URL: 'not a URL' }),
      /valid URL/i,
    );
    assert.throws(
      () => resolveTargetEnvironment('staging', { ...baseEnv, SUPABASE_STAGING_URL: `https://${PRODUCTION_REF}.supabase.co` }),
      /target mismatch/i,
    );
  });

  it('maps EST to Eastern, activates exactly the approved cities, and cancels exactly nine western areas', () => {
    const plan = buildConversionPlan(snapshot(), baseEnv);
    assert.deepEqual(plan.geography.areas, [{
      projectAreaId: 1,
      regionCode: 'eastern',
      cityCodes: [...APPROVED_EASTERN_CITY_CODES],
    }]);
    assert.deepEqual(plan.catalog.areas.filter((area) => area.status === 'canceled').map((area) => area.code), [...WESTERN_AREA_CODES]);
    assert.equal(plan.catalog.areas.filter((area) => area.status === 'canceled').length, 9);
  });

  it('preserves stable legacy western codes while resolving exactly one alias from each semantic group', () => {
    const plan = buildConversionPlan(legacySnapshot(), baseEnv);
    assert.deepEqual(
      plan.catalog.areas.filter((area) => area.status === 'canceled').map((area) => area.code),
      ['JED', 'TAI', 'MED', 'YNB', 'MHD', 'ULA', 'MAK', 'QNF', 'LTH'],
    );
    assert.equal(plan.catalog.areas.filter((area) => area.status === 'canceled').length, 9);
    assert.throws(
      () => buildConversionPlan(legacySnapshot({ areas: [
        ...legacySnapshot().areas,
        { id: 99, code: 'TIF', name: 'duplicate semantic area', status: 'planned', allocated_team_count: 0, sort_order: 99 },
      ] }), baseEnv),
      /western|alias|exact/i,
    );
  });

  it('plans a missing EST area in dry-run without issuing an RPC', async () => {
    const calls = [];
    const result = await executeEasternScopeConversion(
      { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: false },
      { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => legacySnapshot({ includeEastern: false }), rpc: async (...args) => calls.push(args) },
    );
    assert.equal(result.mode, 'dry-run');
    assert.deepEqual(result.canceledAreaCodes, ['JED', 'TAI', 'MED', 'YNB', 'MHD', 'ULA', 'MAK', 'QNF', 'LTH']);
    assert.deepEqual(calls, []);
  });

  it('fails closed on project, configuration, geography, catalog, area, or city drift before a write', () => {
    for (const changed of [
      { project: { ...snapshot().project, project_code: 'WRONG' } },
      { configuration: { id: 13, version: 4 } },
      { project: { ...snapshot().project, geography_version: 8 } },
      { project: { ...snapshot().project, configuration_catalog_version: 10 } },
      { areas: snapshot().areas.slice(0, -1) },
      { cities: snapshot().cities.slice(0, -1) },
    ]) {
      assert.throws(() => buildConversionPlan(snapshot(changed), baseEnv), /mismatch|missing|expected/i);
    }
  });

  it('is dry-run by default and uses distinct deterministic idempotency keys for only audited RPC writes', async () => {
    const calls = [];
    const result = await executeEasternScopeConversion(
      { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: false },
      { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => snapshot(), rpc: async (...args) => calls.push(args) },
    );
    assert.equal(result.mode, 'dry-run');
    assert.deepEqual(calls, []);

    await executeEasternScopeConversion(
      { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
      { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => snapshot(), rpc: async (...args) => calls.push(args) },
    );
    assert.deepEqual(calls.map(([name]) => name), ['provision_project_eastern_area', 'save_project_configuration_catalog', 'save_project_geography']);
    assert.notEqual(calls[0][1].p_idempotency_key, calls[1][1].p_idempotency_key);
    assert.notEqual(calls[1][1].p_idempotency_key, calls[2][1].p_idempotency_key);
    assert.match(calls[0][1].p_command_fingerprint, /^[a-f0-9]{64}$/);
    assert.match(calls[1][1].p_command_fingerprint, /^[a-f0-9]{64}$/);
    assert.match(calls[2][1].p_command_fingerprint, /^[a-f0-9]{64}$/);
  });

  it('permits only the exact post-command state for deterministic receipt replay', () => {
    const completed = snapshot({
      project: {
        ...snapshot().project,
        geography_version: 8,
        configuration_catalog_version: 10,
        scope_type: 'regional', country_code: 'SA', scope_region_code: 'eastern',
      },
      areas: snapshot().areas.map((area) => WESTERN_AREA_CODES.includes(area.code) ? { ...area, status: 'canceled' } : area),
      projectCities: APPROVED_EASTERN_CITY_CODES.map((city_code) => ({ project_area_id: 1, city_code, status: 'active' })),
    });
    assert.doesNotThrow(() => buildConversionPlan(completed, baseEnv));
    assert.throws(() => buildConversionPlan(snapshot({
      project: { ...snapshot().project, configuration_catalog_version: 10 },
    }), baseEnv), /replay|cancellations/i);
  });

  it('requires the exact linked ref before all reads and production guard evidence before any production apply', async () => {
    let reads = 0;
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: false },
        { env: baseEnv, readProjectRef: () => PRODUCTION_REF, readSnapshot: async () => { reads += 1; return snapshot(); } },
      ),
      /linked project ref mismatch/i,
    );
    assert.equal(reads, 0);
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'production', projectCode: EXPECTED_PROJECT_CODE, apply: false },
        { env: { ...baseEnv, SUPABASE_PRODUCTION_URL: `https://${PRODUCTION_REF}.supabase.co`, SUPABASE_PRODUCTION_SECRET_KEY: 'sb_secret_test_only' }, readProjectRef: () => STAGING_REF, readSnapshot: async () => { reads += 1; return snapshot(); } },
      ),
      /linked project ref mismatch/i,
    );
    assert.equal(reads, 0);
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'production', projectCode: EXPECTED_PROJECT_CODE, apply: true },
        { env: { ...baseEnv, SUPABASE_PRODUCTION_URL: `https://${PRODUCTION_REF}.supabase.co`, SUPABASE_PRODUCTION_SECRET_KEY: 'sb_secret_test_only' }, readProjectRef: () => PRODUCTION_REF, readSnapshot: async () => snapshot() },
      ),
      /approval|backup|staging/i,
    );
  });

  it('aborts version drift before RPC calls and never runs geography after catalog RPC failure', async () => {
    const driftCalls = [];
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
        { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => snapshot({ project: { ...snapshot().project, geography_version: 99 } }), rpc: async (...args) => driftCalls.push(args) },
      ),
      /version mismatch/i,
    );
    assert.deepEqual(driftCalls, []);

    const failureCalls = [];
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
        { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => snapshot(), rpc: async (name) => {
          failureCalls.push(name);
          if (name === 'save_project_configuration_catalog') throw new Error('catalog unavailable');
        } },
      ),
      /catalog unavailable/i,
    );
    assert.deepEqual(failureCalls, ['provision_project_eastern_area', 'save_project_configuration_catalog']);
  });

  it('does not write when the snapshot read fails and preserves catalog-before-geography ordering', async () => {
    const readFailureCalls = [];
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
        { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => { throw new Error('snapshot unavailable'); }, rpc: async (...args) => readFailureCalls.push(args) },
      ),
      /snapshot unavailable/i,
    );
    assert.deepEqual(readFailureCalls, []);

    const orderedCalls = [];
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
        { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => snapshot(), rpc: async (name) => { orderedCalls.push(name); if (name === 'save_project_geography') throw new Error('geography unavailable'); } },
      ),
      /geography unavailable/i,
    );
    assert.deepEqual(orderedCalls, ['provision_project_eastern_area', 'save_project_configuration_catalog', 'save_project_geography']);
  });

  it('reuses identical payload fingerprints and idempotency keys on exact retries', async () => {
    const calls = [];
    const deps = { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => snapshot(), rpc: async (...args) => calls.push(args) };
    await executeEasternScopeConversion({ target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true }, deps);
    await executeEasternScopeConversion({ target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true }, deps);
    assert.equal(calls[0][1].p_idempotency_key, calls[3][1].p_idempotency_key);
    assert.equal(calls[0][1].p_command_fingerprint, calls[3][1].p_command_fingerprint);
    assert.equal(calls[1][1].p_idempotency_key, calls[4][1].p_idempotency_key);
    assert.equal(calls[1][1].p_command_fingerprint, calls[4][1].p_command_fingerprint);
    assert.equal(calls[2][1].p_idempotency_key, calls[5][1].p_idempotency_key);
    assert.equal(calls[2][1].p_command_fingerprint, calls[5][1].p_command_fingerprint);
  });

  it('replays only the remaining geography command after a recorded catalog receipt state', async () => {
    const partial = snapshot({
      project: { ...snapshot().project, configuration_catalog_version: 10 },
      areas: snapshot().areas.map((area) => WESTERN_AREA_CODES.includes(area.code) ? { ...area, status: 'canceled' } : area),
    });
    const calls = [];
    await executeEasternScopeConversion(
      { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
      { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => partial, rpc: async (name) => calls.push(name) },
    );
    assert.deepEqual(calls, ['provision_project_eastern_area', 'save_project_geography']);
  });

  it('only replays provisioning when an exact replay has already completed catalog and geography', async () => {
    const completed = snapshot({
      project: {
        ...snapshot().project,
        configuration_catalog_version: 10,
        geography_version: 8,
        scope_type: 'regional',
        country_code: 'SA',
        scope_region_code: 'eastern',
      },
      areas: snapshot().areas.map((area) => WESTERN_AREA_CODES.includes(area.code) ? { ...area, status: 'canceled' } : area),
      projectCities: APPROVED_EASTERN_CITY_CODES.map((city_code) => ({ project_area_id: 1, city_code, status: 'active' })),
    });
    const calls = [];
    await executeEasternScopeConversion(
      { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
      { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => completed, rpc: async (name) => calls.push(name) },
    );
    assert.deepEqual(calls, ['provision_project_eastern_area']);
  });

  it('rejects an impossible geography-before-catalog interruption state with zero RPC calls', async () => {
    const calls = [];
    const inconsistent = snapshot({
      project: {
        ...snapshot().project,
        geography_version: 8,
        scope_type: 'regional',
        country_code: 'SA',
        scope_region_code: 'eastern',
      },
      projectCities: APPROVED_EASTERN_CITY_CODES.map((city_code) => ({ project_area_id: 1, city_code, status: 'active' })),
    });
    await assert.rejects(
      executeEasternScopeConversion(
        { target: 'staging', projectCode: EXPECTED_PROJECT_CODE, apply: true },
        { env: baseEnv, readProjectRef: () => STAGING_REF, readSnapshot: async () => inconsistent, rpc: async (name) => calls.push(name) },
      ),
      /cannot be applied before/i,
    );
    assert.deepEqual(calls, []);
  });

  it('keeps output limited to non-secret operational evidence and source contains no direct SQL mutation', () => {
    const summary = sanitizeConversionSummary({
      target: 'staging', ref: STAGING_REF, projectCode: EXPECTED_PROJECT_CODE,
      secret: 'must-not-appear', token: 'must-not-appear', cityCodes: APPROVED_EASTERN_CITY_CODES,
    });
    assert.deepEqual(summary, {
      target: 'staging', refSuffix: STAGING_REF.slice(-6), projectCode: EXPECTED_PROJECT_CODE,
      cityCodes: [...APPROVED_EASTERN_CITY_CODES],
    });
    const source = fs.readFileSync(path.join(root, 'scripts/scope-school-project-to-eastern.mjs'), 'utf8');
    assert.doesNotMatch(source, /\b(?:update|delete)\s+from\b/i);
    assert.doesNotMatch(source, /\.from\([^)]*\)\.(?:update|delete)\b/);
    assert.doesNotMatch(source, /\.(?:insert|upsert|delete)\s*\(/);
  });
});
