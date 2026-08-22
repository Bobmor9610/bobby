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

test('relock and five locked checks run unconditionally', () => {
  assert.match(
    workflow,
    /name: Always restore APP_ENABLED=false\n\s+if: \$\{\{ always\(\) \}\}[\s\S]*?npx wrangler deploy --env staging --config wrangler\.toml/,
  );
  assert.match(
    workflow,
    /name: Always verify five locked 503 checks\n\s+if: \$\{\{ always\(\) \}\}[\s\S]*?staging:wait:locked -- --consecutive=5/,
  );
});

test('workflow requires distinct credentials for every authenticated role', () => {
  for (const name of [
    'E2E_STAGING_EMAIL', 'E2E_STAGING_PASSWORD',
    'E2E_ADMIN_EMAIL', 'E2E_ADMIN_PASSWORD',
    'E2E_OPERATIONS_MANAGER_EMAIL', 'E2E_OPERATIONS_MANAGER_PASSWORD',
    'E2E_TECHNICIAN_MANAGER_EMAIL', 'E2E_TECHNICIAN_MANAGER_PASSWORD',
    'E2E_TECHNICIAN_EMAIL', 'E2E_TECHNICIAN_PASSWORD',
    'E2E_CUSTOMER_EMAIL', 'E2E_CUSTOMER_PASSWORD',
  ]) {
    assert.match(workflow, new RegExp(`\\b${name}:`));
    assert.match(workflow, new RegExp(`\\b${name}\\n`));
  }
});

test('authenticated release step runs the complete Playwright suite', () => {
  assert.match(
    workflow,
    /name: Run authenticated and smoke E2E[\s\S]*?E2E_APP_ENABLED: "true"[\s\S]*?npm run test:e2e -- --workers=1/,
  );
});

test('captures one 100-percent version for both Staging Workers before candidate deploys', () => {
  const capture = workflow.indexOf('name: Capture exact active Staging rollback versions');
  const apiDeploy = workflow.indexOf('name: Deploy Edge API locked');
  const frontendDeploy = workflow.indexOf('name: Build and deploy Staging frontend');
  assert.ok(capture > 0 && capture < apiDeploy && capture < frontendDeploy);
  assert.match(workflow, /\(cd edge-api && npx wrangler deployments status --env staging --config wrangler\.toml --json\)/);
  assert.match(workflow, /\(cd frontend && npx wrangler deployments status --env staging --config wrangler\.toml --json\)/);
  assert.match(workflow, /cloudflare-deployment-state\.mjs[^\n]*tarkeeb-pro-edge-api-staging/);
  assert.match(workflow, /cloudflare-deployment-state\.mjs[^\n]*tarkeeb-pro-frontend-staging/);
});

test('every candidate failure path rolls both Workers back to the captured IDs before relock', () => {
  const rollback = workflow.indexOf('name: Roll back both Staging Workers after candidate failure');
  const relock = workflow.indexOf('name: Always restore APP_ENABLED=false');
  assert.ok(rollback > 0 && rollback < relock);
  for (const stepId of ['api_deploy', 'frontend_deploy', 'locked_smoke', 'authenticated_e2e']) {
    const candidateStep = workflow.indexOf(`id: ${stepId}`);
    assert.ok(candidateStep > 0 && candidateStep < rollback, `${stepId} must precede rollback`);
  }
  assert.match(workflow, /name: Roll back both Staging Workers after candidate failure\n\s+if: \$\{\{ failure\(\)[^\n]*\}\}/);
  assert.match(workflow, /wrangler rollback "\$FRONTEND_ROLLBACK_VERSION" --env staging --config wrangler\.toml --yes/);
  assert.match(workflow, /wrangler rollback "\$API_ROLLBACK_VERSION" --env staging --config wrangler\.toml --yes/);
  assert.match(workflow, /FRONTEND_ROLLBACK_VERSION: \$\{\{ steps\.rollback\.outputs\.frontend_version \}\}/);
  assert.match(workflow, /API_ROLLBACK_VERSION: \$\{\{ steps\.rollback\.outputs\.api_version \}\}/);
});

test('deployment status JSON and captured IDs are never printed to the release log', () => {
  assert.doesNotMatch(workflow, /deployments status[^\n]*\|\s*tee/);
  assert.doesNotMatch(workflow, /(?:cat|tee)[^\n]*(?:deployment-before|rollback_version)/);
  assert.match(workflow, /deployments status[^\n]*--json[^\n]*> "\$[A-Z_]+"/);
});
