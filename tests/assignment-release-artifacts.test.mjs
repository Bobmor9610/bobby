import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, mkdir, readdir, rm, copyFile } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { prepareRelease } from '../scripts/prepare-assignment-release-artifacts.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
async function fixture(t) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'assignment-release-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const repository = path.join(directory, 'repo');
  await mkdir(path.join(repository, 'docs/handoffs'), { recursive: true });
  await mkdir(path.join(repository, 'supabase/migrations'), { recursive: true });
  const packagePath = 'docs/handoffs/2026-11-04-assignment-release-package.json';
  const release = JSON.parse(await readFile(path.join(source, packagePath), 'utf8'));
  for (const entry of release.requiredAssignmentMigrations) {
    await copyFile(path.join(source, entry.path), path.join(repository, entry.path));
  }
  const save = () => writeFile(path.join(repository, packagePath), JSON.stringify(release));
  await save();
  return { repository, output: path.join(directory, 'review'), release, save };
}

test('produces only the eight reviewed migrations and an inactive manifest', async (t) => {
  const f = await fixture(t);
  const manifest = await prepareRelease(f);
  assert.equal(manifest.approvedForExecution, false);
  assert.equal(manifest.historyRepairIncluded, false);
  assert.equal((await readdir(f.output)).length, 9);
  for (const entry of f.release.requiredAssignmentMigrations) {
    assert.deepEqual(await readFile(path.join(f.output, path.basename(entry.path))),
      await readFile(path.join(f.repository, entry.path)));
  }
});
test('rejects SQL modified after review before creating output', async (t) => {
  const f = await fixture(t);
  await writeFile(path.join(f.repository, f.release.requiredAssignmentMigrations[0].path), 'select 1;');
  await assert.rejects(prepareRelease(f), /hash mismatch/);
  await assert.rejects(readdir(f.output), { code: 'ENOENT' });
});
test('rejects an extra unrelated migration', async (t) => {
  const f = await fixture(t);
  f.release.requiredAssignmentMigrations.push({ version: '20260921125344' }); await f.save();
  await assert.rejects(prepareRelease(f), /allowlist/);
});
test('rejects a changed target or activation approval', async (t) => {
  const f = await fixture(t);
  f.release.targetRef = 'vujcasxqmzltfmstijwu'; await f.save();
  await assert.rejects(prepareRelease(f), /review package/);
  f.release.targetRef = 'ebpdlfweiojtqwrragzc'; f.release.readyForActivation = true; await f.save();
  await assert.rejects(prepareRelease(f), /review package/);
});
test('refuses to overwrite existing output', async (t) => {
  const f = await fixture(t);
  await mkdir(f.output); await writeFile(path.join(f.output, 'keep'), 'owner data');
  await assert.rejects(prepareRelease(f), { code: 'EEXIST' });
  assert.equal(await readFile(path.join(f.output, 'keep'), 'utf8'), 'owner data');
});
test('refuses output inside the migration directory', async (t) => {
  const f = await fixture(t); f.output = path.join(f.repository, 'supabase/migrations/review');
  await assert.rejects(prepareRelease(f), /executable migration history/);
});
