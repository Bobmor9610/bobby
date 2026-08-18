import assert from 'node:assert/strict';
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
  assert.equal(stagingSeed.STAGING_SUPABASE_REF, 'dfxmvsydcjabmlkzmsru');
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
  assert.throws(() => assertStagingTarget('https://dfxmvsydcjabmlkzmsru.supabase.co.evil.example'), /safety gate rejected/);
});

test('seed plan contains distinct admin, technician, and customer accounts', () => {
  assert.equal(STAGING_LIFECYCLE_EMAIL, 'e2e.lifecycle@staging.kumeelalnahab.com');
  assert.equal(
    STAGING_TECHNICIAN_LIFECYCLE_EMAIL,
    'e2e.technician-lifecycle@staging.kumeelalnahab.com',
  );
  const accounts = buildSeedAccounts(seedEnv);
  assert.deepEqual(accounts.map(({ key, role }) => ({ key, role })), [
    { key: 'admin', role: 'admin' },
    { key: 'technician', role: 'technician' },
    { key: 'customer', role: 'customer' },
  ]);
  assert.equal(new Set(accounts.map((account) => account.email)).size, 3);
  assert.equal(accounts.find((account) => account.key === 'admin').authMode, 'rolling_migration');
  const technician = accounts.find((account) => account.key === 'technician');
  assert.equal(technician.technician.excel_technician_code, 'E2E-TECH');
  assert.equal(technician.technician.team_role, 'member');
  assert.equal(accounts.every((account) => account.password.startsWith('Aa1!')), true);
  assert.equal(buildStagingAuthPassword('test-value'), 'Aa1!test-value');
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
});
