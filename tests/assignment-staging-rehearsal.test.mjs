import test from 'node:test';
import assert from 'node:assert/strict';
import { buildManifest, main, STAGING_REF } from '../scripts/test-assignment-staging-rehearsal.mjs';

test('default is offline and reports unexecuted blocked rehearsal', () => {
  const result = main([]);
  assert.equal(result.remoteContacted, false);
  assert.equal(result.writesPerformed, false);
  assert.equal(result.rehearsal, 'blocked');
  assert.equal(result.evidence.elapsedP95Ms, null);
  assert.deepEqual(result.scenarios.find(x => x.name === 'pagination-1001').pages, [500, 500, 1]);
});
test('production, arbitrary targets and missing target are denied before source access', () => {
  for (const target of ['ebpdlfweiojtqwrragzc', 'unknown', '']) assert.throws(() => buildManifest({ target, root: '/nonexistent' }), /TARGET_DENIED/);
  assert.throws(() => main(['--target']), /TARGET_DENIED/);
});
test('explicit confirmation remains blocked until isolation is implemented', () => {
  assert.throws(() => main(['--target', STAGING_REF, '--confirm-staging-assignment-rehearsal']), /EXECUTION_BLOCKED/);
});
test('unknown flags cannot silently alter scope', () => {
  assert.throws(() => main(['--execute']), /Unknown argument/);
});
