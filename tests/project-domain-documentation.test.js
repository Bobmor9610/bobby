import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const canonicalFiles = ['ARCHITECTURE.md', 'API.md', 'DATABASE.md', 'docs/E2E_TESTING.md'];
const combinedDocs = canonicalFiles
  .map((file) => fs.readFileSync(path.join(root, file), 'utf8'))
  .join('\n');
const acceptanceSpec = fs.readFileSync(path.join(root, 'tests/staging-project-domain.spec.js'), 'utf8');

test('canonical documentation contains the unified project release contract', () => {
  for (const term of ['project_configuration_versions', 'execute_project_site_action', 'Idempotency-Key', 'schoolPercentage', 'equipmentPercentage', 'correction_required']) {
    assert.ok(combinedDocs.includes(term), `${term} missing from canonical docs`);
  }
});

test('canonical documentation records scoped routes, evidence privacy, compatibility, and release boundaries', () => {
  for (const term of [
    '/api/projects/:id/configuration/publish',
    '/api/projects/:id/execution/actions',
    '/api/projects/:id/uploader-access',
    '/api/projects/:id/audit',
    'project_execution_evidence',
    'Production is prohibited',
  ]) {
    assert.ok(combinedDocs.includes(term), `${term} missing from canonical docs`);
  }
});

test('canonical documentation records the guarded Eastern conversion and geography ownership boundaries', () => {
  for (const term of [
    'project:scope-eastern',
    'SCHOOL-AC-2026',
    'save_project_configuration_catalog',
    'save_project_geography',
    'operational_regions',
    'operational_cities',
    'education_office',
    'technician coverage',
    '`service_role` grants remain required',
    'Production apply',
  ]) {
    assert.ok(combinedDocs.includes(term), `${term} missing from canonical docs`);
  }
});

test('cross-role Staging acceptance specification declares every approved journey without embedded credentials', () => {
  const names = [
    'admin publishes configuration',
    'uploader previews but cannot commit',
    'technician records delivery and installation',
    'manager returns and approves inspection',
    'operations closes inspected school',
    'customer sees safe dual progress',
    'approved change preserves historical baseline',
    'project roles survive session reload',
  ];
  for (const name of names) assert.ok(acceptanceSpec.includes(`test('${name}'`), `${name} missing`);
  assert.match(acceptanceSpec, /process\.env\.E2E_EXCEL_UPLOADER_EMAIL/);
  assert.match(acceptanceSpec, /process\.env\.E2E_EXCEL_UPLOADER_PASSWORD/);
  assert.doesNotMatch(acceptanceSpec, /[\w.+-]+@(?!example\.invalid)[\w.-]+\.[A-Za-z]{2,}/);
  assert.doesNotMatch(acceptanceSpec, /(?:password|secret)\s*[:=]\s*['"][^'"]+['"]/i);
});
