import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const workflow = fs.readFileSync(new URL('../.github/workflows/staging-release-gate.yml', import.meta.url), 'utf8');
const workerConfig = fs.readFileSync(new URL('../edge-api/wrangler.toml', import.meta.url), 'utf8');

const stagingVars = workerConfig.split('[env.staging.vars]')[1]?.split('\n[')[0] || '';

test('Staging Worker is locked by default', () => {
  assert.match(stagingVars, /^APP_ENABLED = "false"$/m);
  assert.doesNotMatch(stagingVars, /^APP_ENABLED = "true"$/m);
});

test('release gate requires the Staging edge credential before migrations or deployment', () => {
  assert.match(workflow, /STAGING_SMOKE_WINDOW_HEADER: \$\{\{ secrets\.STAGING_SMOKE_WINDOW_HEADER \}\}/);
  assert.match(workflow, /^\s+STAGING_SMOKE_WINDOW_HEADER$/m);
  const edgeCheck = workflow.indexOf('name: Check that the Staging edge admits this gate');
  const migration = workflow.indexOf('name: Preview and apply Staging migrations');
  const deploy = workflow.indexOf('name: Deploy Edge API locked');
  assert.ok(edgeCheck > 0 && edgeCheck < migration && migration < deploy);
  assert.match(workflow.slice(edgeCheck, migration), /node scripts\/check-staging-edge\.mjs/);
});

test('release workflow deploys only from exact Worker directories with explicit configs', () => {
  assert.doesNotMatch(workflow, /npm --prefix .*exec\s+--\s+wrangler/);
  assert.doesNotMatch(workflow, /\bnpx wrangler (?:deploy|secret put|deployments status)(?![^\n]*--config wrangler\.toml)/);
  assert.match(workflow, /working-directory: edge-api[\s\S]*?npx wrangler deploy --env staging --config wrangler\.toml/);
  assert.match(workflow, /working-directory: frontend[\s\S]*?npx wrangler deploy --env staging --config wrangler\.toml/);
});

test('only the temporary E2E deployment enables Staging', () => {
  const enabledDeploys = workflow.match(/npx wrangler deploy[^\n]*--var APP_ENABLED:true[^\n]*/g) || [];
  assert.equal(enabledDeploys.length, 1);
  assert.match(enabledDeploys[0], /--env staging --config wrangler\.toml/);
});

test('final five locked checks run unconditionally without another deploy', () => {
  assert.match(
    workflow,
    /name: Always verify five locked 503 checks\n\s+if: \$\{\{ always\(\) \}\}[\s\S]*?staging:wait:locked -- --consecutive=5/,
  );
  const finalCheck = workflow.indexOf('name: Always verify five locked 503 checks');
  assert.doesNotMatch(workflow.slice(finalCheck), /npx wrangler deploy --env staging --config wrangler\.toml/);
});

// The relock version reaches 100% before every Cloudflare edge serves it; on 2026-12-22 the
// edges answered a mix of 200 and 503 for the whole 40-second default window after a good relock.
test('final locked check allows up to three minutes for the relock to reach every edge', () => {
  const finalCheck = workflow.slice(workflow.indexOf('name: Always verify five locked 503 checks'));
  assert.match(finalCheck, /staging:wait:locked -- --consecutive=5 --attempts=60 --interval-ms=3000 \|/);
});

test('workflow accepts optional role credentials with a required shared Staging fallback', () => {
  for (const name of [
    'E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD',
    'E2E_OPERATIONS_MANAGER_EMAIL', 'E2E_OPERATIONS_MANAGER_PASSWORD',
    'E2E_TECHNICIAN_MANAGER_EMAIL', 'E2E_TECHNICIAN_MANAGER_PASSWORD',
    'E2E_TECHNICIAN_EMAIL', 'E2E_TECHNICIAN_PASSWORD',
    'E2E_CUSTOMER_EMAIL', 'E2E_CUSTOMER_PASSWORD',
  ]) {
    assert.match(workflow, new RegExp(`\\b${name}:`));
  }
  for (const name of ['E2E_STAGING_EMAIL', 'E2E_STAGING_PASSWORD']) {
    assert.match(workflow, new RegExp(`\\b${name}:`));
    assert.match(workflow, new RegExp(`\\b${name}\\n`));
  }
});

test('authenticated release step runs the complete Playwright suite', () => {
  assert.match(
    workflow,
    /name: Run authenticated and smoke E2E[\s\S]*?E2E_APP_ENABLED: "true"[\s\S]*?E2E_ZAMIL_STAGING_FIXTURE: "true"[\s\S]*?E2E_GEOGRAPHY_FIXTURE_ENABLED: "true"[\s\S]*?npm run test:e2e -- --workers=1/,
  );
});

test('geography fixture E2E flag follows successful dedicated provisioning', () => {
  const provision = workflow.indexOf('name: Recreate isolated E2E identities and deterministic geography fixtures');
  const authenticated = workflow.indexOf('name: Run authenticated and smoke E2E');
  assert.ok(provision > 0 && provision < authenticated);
  const provisionBlock = workflow.slice(provision, authenticated);
  assert.match(provisionBlock, /npm run seed:e2e:staging/);
  assert.match(provisionBlock, /geography_fixture_provisioning=passed/);
  assert.match(workflow.slice(authenticated), /E2E_GEOGRAPHY_FIXTURE_ENABLED: "true"/);
});

test('captures the locked candidate API and prior frontend before frontend deployment', () => {
  const capture = workflow.indexOf('name: Capture exact locked API and prior frontend rollback versions');
  const proveLocked = workflow.indexOf('name: Prove captured API rollback version is locked');
  const apiDeploy = workflow.indexOf('name: Deploy Edge API locked');
  const frontendDeploy = workflow.indexOf('name: Build and deploy Staging frontend');
  assert.ok(apiDeploy > 0 && apiDeploy < capture && capture < proveLocked && proveLocked < frontendDeploy);
  assert.match(workflow, /\(cd edge-api && npx wrangler deployments status --env staging --config wrangler\.toml --json\)/);
  assert.match(workflow, /\(cd frontend && npx wrangler deployments status --env staging --config wrangler\.toml --json\)/);
  assert.match(workflow, /cloudflare-deployment-state\.mjs[^\n]*tarkeeb-pro-edge-api-staging/);
  assert.match(workflow, /cloudflare-deployment-state\.mjs[^\n]*tarkeeb-pro-frontend-staging/);
  assert.match(
    workflow,
    /name: Prove captured API rollback version is locked[\s\S]*?staging:wait:locked -- --consecutive=5/,
  );
});

test('candidate relock precedes fallback rollback and no deploy can overwrite a restored API', () => {
  const authenticatedE2e = workflow.indexOf('id: authenticated_e2e');
  const candidateRelock = workflow.indexOf('name: Relock successful Staging candidate');
  const rollback = workflow.indexOf('name: Roll back both Staging Workers after candidate failure');
  const final503 = workflow.indexOf('name: Always verify five locked 503 checks');
  assert.ok(authenticatedE2e > 0 && authenticatedE2e < candidateRelock);
  assert.ok(candidateRelock < rollback && rollback < final503);
  const rollbackBlock = workflow.slice(rollback, final503);
  const afterRollback = workflow.slice(rollback);
  assert.doesNotMatch(afterRollback, /npx wrangler deploy --env staging --config wrangler\.toml/);
  assert.match(
    workflow,
    /name: Relock successful Staging candidate\n\s+working-directory: edge-api[\s\S]*?npx wrangler deploy --env staging --config wrangler\.toml/,
  );
  assert.doesNotMatch(
    workflow,
    /name: Relock successful Staging candidate\n\s+if: \$\{\{ (?:always|failure)\(\)/,
  );
  for (const stepId of ['api_deploy', 'frontend_deploy', 'locked_smoke', 'authenticated_e2e']) {
    const candidateStep = workflow.indexOf(`id: ${stepId}`);
    assert.ok(candidateStep > 0 && candidateStep < rollback, `${stepId} must precede rollback`);
  }
  assert.match(workflow, /name: Roll back both Staging Workers after candidate failure\n\s+if: \$\{\{ failure\(\)[^\n]*\}\}/);
  assert.match(rollbackBlock, /wrangler rollback "\$FRONTEND_ROLLBACK_VERSION" --env staging --config wrangler\.toml --yes/);
  assert.match(rollbackBlock, /wrangler rollback "\$API_ROLLBACK_VERSION" --env staging --config wrangler\.toml --yes/);
  assert.match(workflow, /FRONTEND_ROLLBACK_VERSION: \$\{\{ steps\.rollback\.outputs\.frontend_version \}\}/);
  assert.match(workflow, /API_ROLLBACK_VERSION: \$\{\{ steps\.rollback\.outputs\.api_version \}\}/);
});

test('cleanup conditions model success, earlier failure, and relock failure paths', () => {
  const relockHasFailureCondition = /name: Relock successful Staging candidate\n\s+if: \$\{\{ failure\(\)/.test(workflow);
  const rollbackUsesFailure = /name: Roll back both Staging Workers after candidate failure\n\s+if: \$\{\{ failure\(\)/.test(workflow);
  const finalCheckUsesAlways = /name: Always verify five locked 503 checks\n\s+if: \$\{\{ always\(\)/.test(workflow);

  const model = ({ earlierFailure = false, relockFailure = false } = {}) => {
    let failed = earlierFailure;
    const relockRuns = !failed && !relockHasFailureCondition;
    if (relockRuns && relockFailure) failed = true;
    const rollbackRuns = failed && rollbackUsesFailure;
    return {
      relockRuns,
      rollbackRuns,
      finalCheckRuns: finalCheckUsesAlways,
      finalApiVersion: rollbackRuns ? 'captured' : (relockRuns ? 'candidate-locked' : 'unknown'),
    };
  };

  assert.deepEqual(model(), {
    relockRuns: true,
    rollbackRuns: false,
    finalCheckRuns: true,
    finalApiVersion: 'candidate-locked',
  });
  assert.deepEqual(model({ earlierFailure: true }), {
    relockRuns: false,
    rollbackRuns: true,
    finalCheckRuns: true,
    finalApiVersion: 'captured',
  });
  assert.deepEqual(model({ relockFailure: true }), {
    relockRuns: true,
    rollbackRuns: true,
    finalCheckRuns: true,
    finalApiVersion: 'captured',
  });
});

test('deployment status JSON and captured IDs are never printed to the release log', () => {
  assert.doesNotMatch(workflow, /deployments status[^\n]*\|\s*tee/);
  assert.doesNotMatch(workflow, /(?:cat|tee)[^\n]*(?:deployment-before|rollback_version)/);
  assert.match(workflow, /deployments status[^\n]*--json[^\n]*> "\$[A-Z_]+"/);
});

test('optional Staging runner credential export is encrypted and short-lived', () => {
  assert.match(workflow, /provision_staging_runner_credential:/);
  assert.match(workflow, /postgres\.\$\{ref\}[\s\S]*aws-0-ap-northeast-1\.pooler\.supabase\.com/);
  assert.match(workflow, /openssl pkeyutl -encrypt -pubin/);
  assert.match(workflow, /rsa_padding_mode:oaep/);
  assert.match(workflow, /rsa_oaep_md:sha256/);
  assert.match(workflow, /name: staging-runner-credential-\$\{\{ github\.run_id \}\}-\$\{\{ github\.run_attempt \}\}/);
  assert.match(workflow, /retention-days: 1/);
  assert.doesNotMatch(workflow, /echo[^\n]*SUPABASE_DB_PASSWORD/);
});

test('page snapshots that can hold typed credentials are removed before the evidence upload', () => {
  const strip = workflow.indexOf('name: Remove page snapshots that can contain typed credentials');
  const upload = workflow.indexOf('name: Always upload sanitized release evidence');
  assert.ok(strip > 0 && strip < upload);
  const step = workflow.slice(strip, upload);
  assert.match(step, /if: \$\{\{ always\(\) \}\}/);
  assert.match(step, /find test-results -type f -name 'error-context\.md' -delete/);
  assert.match(step, /find playwright-report\/data -type f -name '\*\.md' -delete/);
});

test('the Daftra trial-account write check is opt-in and defaults to off', () => {
  assert.match(workflow, /^\s+STAGING_DAFTRA_WRITE_CHECK: \$\{\{ vars\.STAGING_DAFTRA_WRITE_CHECK \|\| 'false' \}\}$/m);
  assert.doesNotMatch(workflow, /DAFTRA_WRITES_ENABLED/);
  assert.doesNotMatch(workflow, /DAFTRA_WRITE_ACCOUNT_IDS/);
});
