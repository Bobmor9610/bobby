let assetsPromise;

const loadPdfAssets = () => {
  if (!assetsPromise) {
    assetsPromise = Promise.all([
      import(/* webpackIgnore: true */ '/pdf/jspdf.umd.min.js'),
      fetch('/pdf/report-font.ttf').then(async (response) => {
        if (!response.ok) throw new Error('Unable to load PDF font.');
        const bytes = new Uint8Array(await response.arrayBuffer());
        let binary = '';
        for (let start = 0; start < bytes.length; start += 16384) binary += String.fromCharCode(...bytes.subarray(start, start + 16384));
        return btoa(binary);
      }),
    ]).then(([, font]) => ({ JsPDF: window.jspdf.jsPDF, font })).catch((error) => {
      assetsPromise = null;
      throw error;
    });
  }
  return assetsPromise;
};

// Draw actual PDF text and table borders; never turn the report into a canvas/image.
export function renderTextPdf(element, { JsPDF, font, orientation = 'portrait', title = '' }) {
  const doc = new JsPDF({ orientation, unit: 'mm', format: 'a4', compress: true, putOnlyUsedFonts: true });
  doc.addFileToVFS('report-font.ttf', font);
  doc.addFont('report-font.ttf', 'Report', 'normal');
  doc.setFont('Report');
  doc.setR2L(false); // jsPDF's bidi engine orders mixed Arabic/Latin runs itself.
  doc.setProperties({ title });
  const margin = 10;
  const width = doc.internal.pageSize.getWidth() - margin * 2;
  const bottom = doc.internal.pageSize.getHeight() - 13;
  const rtl = element.dir === 'rtl';
  let y = margin;
  const clean = (value) => String(value || '').replace(/[\u202a-\u202e\u2066-\u2069]/g, '').replace(/[ \t]+/g, ' ').trim();
  const newPage = () => { doc.addPage(); y = margin; };
  const wrap = (value, size, maxWidth) => {
    doc.setFontSize(size);
    return clean(value).split(/\n+/).flatMap((line) => doc.splitTextToSize(line, Math.max(4, maxWidth)));
  };
  const text = (lines, x, top, cellWidth, size, color, align = rtl ? 'right' : 'left') => {
    doc.setFontSize(size);
    doc.setTextColor(...color);
    lines.forEach((line, index) => doc.text(line, align === 'right' ? x + cellWidth : align === 'center' ? x + cellWidth / 2 : x, top + (index + 1) * size * 0.48, { align }));
  };
  const paragraph = (value, { size = 9, band = false, center = false } = {}) => {
    if (!clean(value)) return;
    const lines = wrap(value, size, width - 4);
    for (const line of lines) {
      const height = size * 0.48 + 3;
      if (y + height > bottom) newPage();
      if (band) { doc.setFillColor(23, 107, 135); doc.rect(margin, y, width, height, 'F'); }
      text([line], margin + 2, y + 0.5, width - 4, size, band ? [255, 255, 255] : [23, 32, 51], center || band ? 'center' : undefined);
      y += height;
    }
    y += 1;
  };
  const table = (node) => {
    const rows = Array.from(node.rows);
    if (!rows.length) return;
    const count = Math.max(...rows.map((row) => Array.from(row.cells).reduce((sum, cell) => sum + (cell.colSpan || 1), 0)));
    const widths = Array(count).fill(width / count);
    const first = Array.from(rows[0].cells);
    if (first.length === count) {
      const declared = first.map((cell) => /%$/.test(cell.style.width) ? parseFloat(cell.style.width) * width / 100 : 0);
      const remaining = width - declared.reduce((sum, item) => sum + item, 0);
      const unset = declared.filter((item) => !item).length;
      if (remaining > 0 && unset) declared.forEach((item, index) => { widths[index] = item || remaining / unset; });
    }
    const headers = rows.filter((row) => row.parentElement.tagName === 'THEAD');
    const size = count > 7 ? 7 : 8.5;
    const lineHeight = size * 0.48;
    const drawRow = (row, repeat = false) => {
      let column = 0;
      const cells = Array.from(row.cells).map((cell) => {
        const span = cell.colSpan || 1;
        const cellWidth = widths.slice(column, column + span).reduce((sum, item) => sum + item, 0);
        const x = rtl ? margin + width - widths.slice(0, column + span).reduce((sum, item) => sum + item, 0) : margin + widths.slice(0, column).reduce((sum, item) => sum + item, 0);
        column += span;
        return { cell, x, width: cellWidth, lines: wrap(cell.textContent, size, cellWidth - 4) };
      });
      const lineCount = Math.max(1, ...cells.map((cell) => cell.lines.length));
      let offset = 0;
      while (offset < lineCount) {
        if (y + lineHeight + 4 > bottom) {
          newPage();
          if (!repeat && !headers.includes(row)) headers.forEach((header) => drawRow(header, true));
        }
        const available = Math.max(1, Math.floor((bottom - y - 4) / lineHeight));
        const take = Math.min(lineCount - offset, available);
        const height = Math.max(8, take * lineHeight + 4);
        for (const { cell, x, width: cellWidth, lines } of cells) {
          doc.setFillColor(...(cell.tagName === 'TH' ? [232, 241, 247] : [255, 255, 255]));
          doc.setDrawColor(159, 178, 195);
          doc.setLineWidth(0.2);
          doc.rect(x, y, cellWidth, height, 'FD');
          text(lines.slice(offset, offset + take), x + 2, y + 1, cellWidth - 4, size, [23, 32, 51]);
          const anchor = cell.querySelector('a[href]');
          const href = anchor?.getAttribute('href') || '';
          if (/^https?:\/\//i.test(href)) doc.link(x, y, cellWidth, height, { url: href });
        }
        y += height;
        offset += take;
      }
    };
    rows.forEach((row) => {
      const height = Math.max(8, ...Array.from(row.cells).map((cell) => wrap(cell.textContent, size, width / count - 4).length * lineHeight + 4));
      if (height < bottom - margin && y + height > bottom) { newPage(); if (!headers.includes(row)) headers.forEach((header) => drawRow(header, true)); }
      drawRow(row);
    });
    y += 2;
  };
  const walk = (node) => {
    if (node.nodeType === 3) { if (clean(node.textContent)) paragraph(node.textContent); return; }
    if (node.nodeType !== 1 || ['STYLE', 'SCRIPT', 'CANVAS', 'IMG'].includes(node.tagName)) return;
    if (node.tagName === 'TABLE') { table(node); return; }
    if (/^H[1-6]$/.test(node.tagName)) { paragraph(node.textContent, { size: node.tagName === 'H1' ? 15 : 11, center: true }); return; }
    if (node.classList.contains('section-title')) { paragraph(node.textContent, { size: 10, band: true }); return; }
    const blocks = Array.from(node.children).some((child) => /^(DIV|SECTION|HEADER|TABLE|H[1-6]|P|ARTICLE)$/.test(child.tagName));
    if (!blocks) { paragraph(node.textContent); return; }
    Array.from(node.childNodes).forEach(walk);
  };
  walk(element);
  const total = doc.getNumberOfPages();
  for (let page = 1; page <= total; page += 1) { doc.setPage(page); doc.setFontSize(7); doc.setTextColor(100, 116, 139); doc.text(`${page} / ${total}`, doc.internal.pageSize.getWidth() / 2, bottom + 7, { align: 'center' }); }
  return doc;
}

export async function downloadTextPdf(element, { filename, orientation = 'portrait' }) {
  const assets = await loadPdfAssets();
  const doc = renderTextPdf(element, { ...assets, orientation, title: filename });
  await doc.save(filename, { returnPromise: true });
}
