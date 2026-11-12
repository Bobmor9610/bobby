import { createHash } from 'node:crypto';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const versions = ['20261031002951', '20261031005136', '20261031005844',
  '20261031011449', '20261031020000', '20261031160453', '20261104000100', '20261104000200'];
const hash = (data) => createHash('sha256').update(data).digest('hex');

// Offline preparation only: no credentials, database connections or deployment commands.
export async function prepareRelease({ repository = root, output }) {
  if (!output) throw new Error('An output directory is required');
  const target = path.resolve(output);
  const migrations = path.resolve(repository, 'supabase/migrations');
  const relative = path.relative(migrations, target);
  if (relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative))) {
    throw new Error('Output must not be inside executable migration history');
  }
  const release = JSON.parse(await readFile(path.join(repository,
    'docs/handoffs/2026-11-04-assignment-release-package.json'), 'utf8'));
  if (release.targetRef !== 'ebpdlfweiojtqwrragzc' || release.templatesOnly !== true ||
      release.readyForActivation !== false || release.productionMutationApproved !== false) {
    throw new Error('Expected an unapproved, inactive Production review package');
  }
  const entries = release.requiredAssignmentMigrations;
  if (!Array.isArray(entries) || JSON.stringify(entries.map((x) => x.version)) !== JSON.stringify(versions)) {
    throw new Error('Release migration allowlist differs from the eight reviewed versions');
  }
  const files = [];
  for (const entry of entries) {
    if (!new RegExp(`^supabase/migrations/${entry.version}_[a-z_]+\\.sql$`).test(entry.path)) {
      throw new Error('Invalid migration path');
    }
    const data = await readFile(path.join(repository, entry.path));
    if (hash(data) !== entry.sha256) throw new Error(`Migration hash mismatch: ${entry.version}`);
    files.push({ name: path.basename(entry.path), data, sha256: entry.sha256 });
  }
  // Validate everything before creating anything; exclusive mkdir refuses existing output.
  await mkdir(target);
  for (const file of files) await writeFile(path.join(target, file.name), file.data, { flag: 'wx' });
  const manifest = { kind: 'assignment-offline-review-artifacts', targetRef: release.targetRef,
    approvedForExecution: false, historyRepairIncluded: false, activationIncluded: false,
    files: files.map(({ name, sha256 }) => ({ name, sha256 })) };
  await writeFile(path.join(target, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n', { flag: 'wx' });
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prepareRelease({ output: process.argv[2] }).then((manifest) => {
    console.log(`Prepared ${manifest.files.length} reviewed SQL artifacts; execution remains unapproved.`);
  }).catch((error) => { console.error(error.message); process.exitCode = 1; });
}
