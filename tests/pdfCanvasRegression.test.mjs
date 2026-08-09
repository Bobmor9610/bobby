import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from '@playwright/test';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const helperPath = path.join(repositoryRoot, 'frontend/src/utils/pdfExportDom.js');
const html2pdfBundlePath = path.join(repositoryRoot, 'frontend/node_modules/html2pdf.js/dist/html2pdf.bundle.min.js');

const loadProductionHelper = () => fs
  .readFileSync(helperPath, 'utf8')
  .replaceAll('export const createPdfExportRoot', 'window.createPdfExportRoot')
  .replaceAll('export const preparePdfClone', 'window.preparePdfClone');

test('html2pdf toCanvas has raster content for Arabic RTL and English LTR export roots', async () => {
  assert.ok(fs.existsSync(helperPath), `Missing production helper: ${helperPath}`);
  assert.ok(fs.existsSync(html2pdfBundlePath), `Missing installed html2pdf bundle: ${html2pdfBundlePath}`);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: loadProductionHelper() });
    await page.addScriptTag({ path: html2pdfBundlePath });

    for (const sample of [
      { direction: 'rtl', text: 'تقرير متابعة الطلبات العربية' },
      { direction: 'ltr', text: 'English order monitoring report' },
    ]) {
      const result = await page.evaluate(async ({ direction, text }) => {
        const root = window.createPdfExportRoot({ direction, fontFamily: 'Arial, sans-serif', minimumHeight: 240 });
        root.innerHTML = `<h1>${text}</h1><p>${text}</p>`;
        document.body.appendChild(root);

        try {
          const worker = window.html2pdf()
            .set({
              margin: 8,
              html2canvas: {
                backgroundColor: '#ffffff',
                logging: false,
                onclone: window.preparePdfClone,
                scale: 1,
                windowWidth: 1120,
              },
              jsPDF: { format: 'a4', orientation: 'landscape', unit: 'mm' },
            })
            .from(root);
          await worker.toCanvas();
          const canvas = await worker.get('canvas');
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let hasNonWhitePixel = false;
          for (let index = 0; index < pixels.length; index += 4) {
            if (pixels[index] < 245 || pixels[index + 1] < 245 || pixels[index + 2] < 245) {
              hasNonWhitePixel = true;
              break;
            }
          }
          await worker.toPdf();
          const pdf = await worker.outputPdf('arraybuffer');
          return {
            canvasHeight: canvas.height,
            canvasWidth: canvas.width,
            hasNonWhitePixel,
            pdfHeader: Array.from(new Uint8Array(pdf.slice(0, 5))),
          };
        } finally {
          root.remove();
        }
      }, sample);

      assert.ok(result.canvasWidth > 0, `${sample.direction}: canvas width must be non-zero`);
      assert.ok(result.canvasHeight > 0, `${sample.direction}: canvas height must be non-zero`);
      assert.equal(result.hasNonWhitePixel, true, `${sample.direction}: canvas must contain report ink`);
      assert.deepEqual(result.pdfHeader, [37, 80, 68, 70, 45], `${sample.direction}: generated artifact must be a PDF`);
    }
  } finally {
    await browser.close();
  }
});
