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

test('the Supabase client exposes its configured URL for the runtime cleanup guard', () => {
  const client = stagingSeed.createStagingServiceClient({
    SUPABASE_STAGING_URL: STAGING_SUPABASE_URL,
    SUPABASE_STAGING_SECRET_KEY: 'staging-test-secret',
  });
  assert.equal(client.supabaseUrl, STAGING_SUPABASE_URL);
});

test('school import cleanup removes exact audit rows before the project graph', async () => {
  const sequence = [];
  const project = {
    id: 41,
    project_code: 'E2E-SCHOOL-IMPORT-ORDERING',
    name: '[E2E] School Import Ordering',
  };
  let projectRead = false;
  const deletionBuilder = (table) => ({
    delete() {
      sequence.push(`graph:${table}`);
      return this;
    },
    eq() { return this; },
    then(resolve, reject) {
      return Promise.resolve({ error: null }).then(resolve, reject);
    },
  });
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      if (table !== 'projects' || projectRead) return deletionBuilder(table);
      projectRead = true;
      return {
        select() { return this; },
        like() { return Promise.resolve({ data: [project], error: null }); },
      };
    },
  };

  const result = await stagingSeed.cleanupStagingSchoolImportProjects(client, {
    deleteProjectAuditLogs: async (_client, verifiedProject) => {
      assert.deepEqual(verifiedProject, project);
      sequence.push('audit:41');
      return { removedAuditLogCount: 2 };
    },
  });

  assert.equal(sequence[0], 'audit:41');
  assert.deepEqual(result, { removedProjectIds: [41], removedAuditLogCount: 2 });
});

test('school import cleanup can retry safely after a partial graph failure', async () => {
  const project = {
    id: 42,
    project_code: 'E2E-SCHOOL-IMPORT-RETRY',
    name: '[E2E] School Import Retry',
  };
  let projectDeleted = false;
  let failedOnce = false;
  let auditCalls = 0;
  const client = {
    supabaseUrl: STAGING_SUPABASE_URL,
    from(table) {
      let deleting = false;
      let readingProjects = false;
      return {
        select() {
          readingProjects = table === 'projects';
          return this;
        },
        like() {
          return Promise.resolve({ data: projectDeleted ? [] : [project], error: null });
        },
        delete() {
          deleting = true;
          return this;
        },
        eq() { return this; },
        then(resolve, reject) {
          let result = { error: null };
          if (deleting && table === 'project_sites' && !failedOnce) {
            failedOnce = true;
            result = { error: { message: 'synthetic partial failure' } };
          } else if (deleting && table === 'projects') {
            projectDeleted = true;
          } else if (readingProjects) {
            result = { data: projectDeleted ? [] : [project], error: null };
          }
          return Promise.resolve(result).then(resolve, reject);
        },
      };
    },
  };
  const deleteProjectAuditLogs = async () => {
    auditCalls += 1;
    return { removedAuditLogCount: auditCalls === 1 ? 2 : 0 };
  };

  await assert.rejects(
    () => stagingSeed.cleanupStagingSchoolImportProjects(client, { deleteProjectAuditLogs }),
    /synthetic partial failure/,
  );
  const retried = await stagingSeed.cleanupStagingSchoolImportProjects(client, {
    deleteProjectAuditLogs,
  });

  assert.equal(projectDeleted, true);
  assert.equal(auditCalls, 2);
  assert.deepEqual(retried, { removedProjectIds: [42], removedAuditLogCount: 0 });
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
