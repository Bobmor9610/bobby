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

test('html2pdf capture preserves Arabic RTL and English LTR direction and ink alignment', async () => {
  assert.ok(fs.existsSync(helperPath), `Missing production helper: ${helperPath}`);
  assert.ok(fs.existsSync(html2pdfBundlePath), `Missing installed html2pdf bundle: ${html2pdfBundlePath}`);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
    await page.setContent('<!doctype html><html><body></body></html>');
    await page.addScriptTag({ content: loadProductionHelper() });
    await page.addScriptTag({ path: html2pdfBundlePath });

    for (const sample of [
      { direction: 'rtl', text: 'اتجاه' },
      { direction: 'ltr', text: 'DIRECTION' },
    ]) {
      const result = await page.evaluate(async ({ direction, text }) => {
        let captureDirection = null;
        const root = window.createPdfExportRoot({
          direction,
          fontFamily: 'Arial, sans-serif',
          minimumHeight: 240,
        });
        root.innerHTML = [
          '<div style="box-sizing:border-box;width:auto;margin-right:320px;',
          'font-size:42px;font-weight:700;line-height:1.2;text-align:start;',
          `color:#000;background:#fff">${text}</div>`,
        ].join('');
        document.body.appendChild(root);
        const rootOuterWidth = root.getBoundingClientRect().width;

        try {
          const worker = window.html2pdf()
            .set({
              margin: 8,
              html2canvas: {
                backgroundColor: '#ffffff',
                logging: false,
                onclone: (clonedDocument) => {
                  window.preparePdfClone(clonedDocument);
                  const captureRoot = clonedDocument.querySelector(
                    '.html2pdf__container [data-pdf-export="true"]'
                  );
                  captureDirection = captureRoot
                    ? clonedDocument.defaultView.getComputedStyle(captureRoot).direction
                    : null;
                },
                scale: 1,
                windowWidth: 1120,
              },
              jsPDF: { format: 'a4', orientation: 'landscape', unit: 'mm' },
            })
            .from(root);
          await worker.toCanvas();
          const canvas = await worker.get('canvas');
          const pixels = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
          let darkPixelCount = 0;
          let inkMinX = canvas.width;
          let inkMaxX = -1;
          for (let y = 0; y < canvas.height; y += 1) {
            for (let x = 0; x < canvas.width; x += 1) {
              const index = (y * canvas.width + x) * 4;
              if (
                pixels[index + 3] > 0
                && pixels[index] < 160
                && pixels[index + 1] < 160
                && pixels[index + 2] < 160
              ) {
                darkPixelCount += 1;
                inkMinX = Math.min(inkMinX, x);
                inkMaxX = Math.max(inkMaxX, x);
              }
            }
          }
          await worker.toPdf();
          const pdf = await worker.outputPdf('arraybuffer');
          return {
            canvasHeight: canvas.height,
            canvasWidth: canvas.width,
            rootOuterWidth,
            captureDirection,
            darkPixelCount,
            inkMinX,
            inkMaxX,
            pdfHeader: Array.from(new Uint8Array(pdf.slice(0, 5))),
          };
        } finally {
          root.remove();
        }
      }, sample);

      assert.ok(result.canvasWidth > 0, `${sample.direction}: canvas width must be non-zero`);
      assert.equal(result.rootOuterWidth, 1060, `${sample.direction}: padding must stay inside the A4 capture width`);
      assert.ok(result.canvasHeight > 0, `${sample.direction}: canvas height must be non-zero`);
      assert.ok(
        result.darkPixelCount > 50,
        `${sample.direction}: canvas must contain enough report ink ${JSON.stringify(result)}`
      );
      if (sample.direction === 'rtl') {
        assert.ok(
          result.inkMinX > result.canvasWidth * 0.55,
          'rtl: ink must occupy the right side of the canvas'
        );
      } else {
        assert.ok(
          result.inkMaxX < result.canvasWidth * 0.45,
          'ltr: ink must occupy the left side of the canvas'
        );
      }
      assert.equal(
        result.captureDirection,
        sample.direction,
        `${sample.direction}: captured root direction must be preserved`
      );
      assert.deepEqual(
        result.pdfHeader,
        [37, 80, 68, 70, 45],
        `${sample.direction}: generated artifact must have a PDF signature`
      );
    }
  } finally {
    await browser.close();
  }
});
