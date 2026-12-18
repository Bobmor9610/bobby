// Every aw2-* class the installation accounting and copper screens use is defined in a stylesheet they load, and the
// page and the technician copper section load it (the screens once shipped with no tab, stat or field styles).
const fs = require('fs');
const path = require('path');

const src = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(src, p), 'utf8');
const jsxFiles = (dir) => fs.readdirSync(path.join(src, dir))
  .filter((f) => f.endsWith('.jsx') && !f.endsWith('.test.jsx')).map((f) => `${dir}/${f}`);

const screens = [...jsxFiles('components/installationAccounting'), ...jsxFiles('components/copper'), 'pages/InstallationAccounting.jsx'];
const css = read('components/installationAccounting/InstallationAccounting.css') + read('components/awV2/AwV2.css');

test('every aw2 class used by the screens is defined', () => {
  const used = new Set();
  for (const file of screens) for (const m of read(file).matchAll(/\baw2-[a-z0-9-]+/g)) used.add(m[0]);
  const missing = [...used].filter((c) => !new RegExp(`\\.${c}(?![a-z0-9-])`).test(css)).sort();
  expect(missing).toEqual([]);
});

test('the stylesheet pulls in the shared aw2 classes and both entry points import it', () => {
  expect(read('components/installationAccounting/InstallationAccounting.css')).toMatch(/@import '\.\.\/awV2\/AwV2\.css';/);
  expect(read('pages/InstallationAccounting.jsx')).toContain("import '../components/installationAccounting/InstallationAccounting.css';");
  expect(read('components/copper/TechnicianCopperSection.jsx')).toContain("import '../installationAccounting/InstallationAccounting.css';");
});

test('field controls have a visible border, a touch-sized height and a focus outline', () => {
  const own = read('components/installationAccounting/InstallationAccounting.css');
  const rule = own.match(/\.aw2-field input:not\(\[type="radio"\]\)[^{]*\{([^}]*)\}/);
  expect(rule).not.toBeNull();
  expect(rule[1]).toMatch(/border: 1px solid var\(--line\)/);
  expect(rule[1]).toMatch(/min-height: 44px/);
  expect(own).toMatch(/\.aw2-field textarea:focus-visible \{ outline: 3px solid var\(--focus-ring\)/);
});
