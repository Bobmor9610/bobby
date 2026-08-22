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
