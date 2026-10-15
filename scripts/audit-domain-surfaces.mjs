import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const app = fs.readFileSync(path.join(root, 'frontend/src/App.js'), 'utf8');
const matcher = fs.readFileSync(path.join(root, 'edge-api/src/routeMatcher.js'), 'utf8');
const uiRoutes = [...app.matchAll(/<Route\s+path="([^"]+)"/g)].map(match => match[1]);
const apiRoutes = [...matcher.matchAll(/\{ id: "([^"]+)", method: "([A-Z]+)", (.+?) \}/g)]
  .map(match => ({ id: match[1], method: match[2], definition: match[3] }));
const findings = [];
const files = [];
function scan(directory) {
  if (!fs.existsSync(directory)) return;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (['node_modules', 'build', 'dist', '.git'].includes(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) scan(absolute);
    else if (/\.(?:js|jsx|mjs|cjs|json|toml|ya?ml|sh|service)$/.test(entry.name)
      && !/\.(?:test|spec)\./.test(entry.name) && entry.name !== 'package-lock.json') files.push(absolute);
  }
}
for (const directory of ['frontend/src', 'frontend/cloudflare', 'edge-api/src', 'scripts', 'ops', 'desktop', '.github/workflows']) scan(path.join(root, directory));
for (const absolute of files) {
  const lines = fs.readFileSync(absolute, 'utf8').split('\n');
  lines.forEach((line, index) => {
    // Email identities and explicitly retained legacy routes are not outbound URLs.
    const urls = line.match(/https?:\/\/(?:[a-z0-9-]+\.)*kumeelalnahab\.com\b/gi);
    if (urls) findings.push({ file: path.relative(root, absolute), line: index + 1, origins: [...new Set(urls)] });
  });
}
const remote = process.argv.includes('--remote');
const navigation = [];
if (remote) {
  // GET document shells only; no authenticated reads or business mutations.
  const paths = [...new Set(uiRoutes.map(route => route.replace(/:[\w]+/g, '1').replace(/\*/g, '')))];
  let cursor = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (cursor < paths.length) {
      const pathname = paths[cursor++];
      try {
        const response = await fetch(new URL(pathname, 'https://staging.trkeebpro.app'), {
          headers: { Accept: 'text/html' }, redirect: 'manual', signal: AbortSignal.timeout(15000),
        });
        const body = await response.text();
        navigation.push({ path: pathname, status: response.status,
          ok: response.status === 200 && /text\/html/.test(response.headers.get('content-type') || '') && /<div id="root"/.test(body) });
      } catch { navigation.push({ path: pathname, status: 0, ok: false }); }
    }
  }));
}
const report = {
  ok: findings.length === 0 && navigation.every(check => check.ok),
  checkedAt: new Date().toISOString(), filesScanned: files.length,
  uiRoutes, apiRoutes, legacyOutboundOrigins: findings,
  navigation: navigation.sort((a, b) => a.path.localeCompare(b.path)),
  limitation: 'Document-shell reachability is not authenticated UI or business-flow verification. API inventory is static; no mutation routes are invoked.',
};
console.log(JSON.stringify(report, null, 2));
process.exitCode = report.ok ? 0 : 1;
