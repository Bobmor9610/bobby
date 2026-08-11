import { createPdfExportRoot, preparePdfClone } from './pdfExportDom';

describe('PDF export capture root', () => {
  it('keeps the report in document flow while hiding only the live root', () => {
    const root = createPdfExportRoot({ direction: 'rtl', fontFamily: 'Tahoma', minimumHeight: 720 });

    expect(root.dataset.pdfExport).toBe('true');
    expect(root.dir).toBe('rtl');
    expect(root.style.position).toBe('relative');
    expect(root.style.boxSizing).toBe('border-box');
    expect(root.style.width).toBe('1060px');
    expect(root.style.maxWidth).toBe('1060px');
    expect(root.style.minHeight).toBe('720px');
    expect(root.style.visibility).toBe('hidden');
    expect(root.style.display).not.toBe('none');
  });

  it('makes the matching clone visible without moving it out of flow', () => {
    const clone = document.implementation.createHTMLDocument('pdf clone');
    clone.body.innerHTML = '<div data-pdf-export="true" style="position:absolute;overflow:hidden;visibility:hidden"></div>';

    preparePdfClone(clone);

    const root = clone.querySelector('[data-pdf-export="true"]');
    expect(root.style.position).toBe('relative');
    expect(root.style.boxSizing).toBe('border-box');
    expect(root.style.width).toBe('1060px');
    expect(root.style.overflow).toBe('visible');
    expect(root.style.visibility).toBe('visible');
    expect(root.style.pointerEvents).toBe('auto');
  });

  it('does nothing when html2canvas supplies a clone without an export root', () => {
    const clone = document.implementation.createHTMLDocument('empty clone');
    expect(() => preparePdfClone(clone)).not.toThrow();
  });
});
