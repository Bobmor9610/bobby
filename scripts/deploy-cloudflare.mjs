import { spawnSync } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

const edgeApiOrigin = requiredEnv('CLOUDFLARE_API_ORIGIN');
const importJobsQueueName = process.env.CLOUDFLARE_IMPORT_QUEUE || 'tarkeeb-import-jobs';

function requiredEnv(name) {
  const value = String(process.env[name] || '').trim();
  if (!value) {
    throw new Error(`${name} is required. Copy .env.example and provide the new Cloudflare Workers.dev URL.`);
  }
  return value;
}

function run(command, args, cwd) {
  const result = spawnSync(command, args, {
    cwd,
    env: process.env,
    stdio: 'inherit',
  });

  if (result.error) {
    throw result.error;
  }

  if (result.status !== 0) {
    throw new Error(`Command failed: ${command} ${args.join(' ')}`);
  }
}

function runCapture(command, args, cwd) {
  return spawnSync(command, args, {
    cwd,
    env: process.env,
    encoding: 'utf8',
  });
}

function wranglerScript(cwd) {
  return path.join(cwd, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
}

function runWrangler(args, cwd) {
  run(process.execPath, [wranglerScript(cwd), ...args], cwd);
}

function ensureQueue(queueName) {
  const edgeApiDir = path.join(repoRoot, 'edge-api');
  const result = runCapture(
    process.execPath,
    [wranglerScript(edgeApiDir), 'queues', 'create', queueName],
    edgeApiDir
  );

  if (result.status === 0) {
    return;
  }

  const output = `${result.stdout || ''}\n${result.stderr || ''}`;
  if (/already exists|already taken/i.test(output)) {
    return;
  }

  throw new Error(output || `Unable to create queue ${queueName}`);
}

const edgeApiDir = path.join(repoRoot, 'edge-api');
const frontendDir = path.join(repoRoot, 'frontend');

console.log(`Using edge API origin: ${edgeApiOrigin}`);
ensureQueue(importJobsQueueName);
runWrangler(['deploy'], edgeApiDir);
run('npm', ['run', 'cf:build'], frontendDir);
runWrangler(
  [
    'deploy',
    '--var',
    `API_ORIGIN:${edgeApiOrigin}`,
    '--var',
    `EXCEL_UPLOAD_ORIGIN:${String(process.env.EXCEL_UPLOAD_ORIGIN || '').trim()}`,
  ],
  frontendDir
);
console.log('Cloudflare deployment complete. No database migration was executed.');
