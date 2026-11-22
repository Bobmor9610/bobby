import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

for (const directory of ['edge-api', 'frontend']) {
  test(`${directory} Wrangler entrypoints deploy the configuration checked by its gate`, () => {
    const manifest = JSON.parse(fs.readFileSync(new URL(`../${directory}/package.json`, import.meta.url)));
    const entrypoints = Object.entries(manifest.scripts).filter(([, command]) => /\bwrangler (?:deploy|dev)\b/.test(command));
    assert(entrypoints.length >= 3);
    for (const [name, command] of entrypoints) {
      assert.match(command, /\bwrangler (?:deploy|dev) --config wrangler\.toml\b/, name);
    }
    assert(fs.existsSync(new URL(`../${directory}/wrangler.toml`, import.meta.url)));
    const staging = manifest.scripts[directory === 'edge-api' ? 'deploy:staging' : 'cf:deploy:staging'];
    assert.match(staging, /staging:gate:remote/);
    assert.match(staging, /--env staging/);
  });
}
