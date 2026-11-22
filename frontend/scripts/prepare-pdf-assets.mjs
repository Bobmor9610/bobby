import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const target = path.join(root, 'public/pdf');
await fs.mkdir(target, { recursive: true });
for (const [source, destination] of [
  ['src/utils/downloadTextPdf.js', 'download-text-pdf.mjs'],
  ['node_modules/jspdf/dist/jspdf.umd.min.js', 'jspdf.umd.min.js'],
  ['node_modules/jspdf/LICENSE', 'JSPDF-LICENSE.txt'],
]) await fs.copyFile(path.join(root, source), path.join(target, destination));
console.log('Prepared local PDF renderer and licensed JavaScript assets.');
