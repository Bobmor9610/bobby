import { createPdfExportRoot, preparePdfClone } from './pdfExportDom';

describe('PDF export capture root', () => {
  it('keeps the report in document flow so html2pdf measures a non-zero height', () => {
    const root = createPdfExportRoot({ direction: 'rtl', fontFamily: 'Tahoma', minimumHeight: 720 });

    expect(root.dataset.pdfExport).toBe('true');
    expect(root.dir).toBe('rtl');
    expect(root.style.position).toBe('relative');
    expect(root.style.minHeight).toBe('720px');
    expect(root.style.visibility).toBe('hidden');
  });

  it('preserves in-flow positioning in the document cloned by html2canvas', () => {
    document.body.innerHTML = '<div data-pdf-export="true" style="position:absolute;overflow:hidden"></div>';

    preparePdfClone(document);

    const clonedRoot = document.querySelector('[data-pdf-export="true"]');
    expect(clonedRoot.style.position).toBe('relative');
    expect(clonedRoot.style.overflow).toBe('visible');
    expect(clonedRoot.style.visibility).toBe('visible');
  });
});
