import { renderTextPdf } from './downloadTextPdf';

test('preserves safe map hyperlinks in selectable PDF tables', () => {
  const links = [];
  class FakePdf {
    constructor() {
      this.internal = { pageSize: { getWidth: () => 200, getHeight: () => 100 } };
      return new Proxy(this, { get: (target, key) => key in target ? target[key] : () => {} });
    }
    splitTextToSize(value) { return [value]; }
    getNumberOfPages() { return 1; }
    link(x, y, width, height, options) { links.push({ x, y, width, height, ...options }); }
  }
  const root = document.createElement('div');
  root.innerHTML = '<table><thead><tr><th>Map</th></tr></thead><tbody><tr><td><a href="https://www.google.com/maps/search/?api=1&amp;query=Riyadh">Open map</a></td></tr><tr><td><a href="javascript:alert(1)">Unsafe</a></td></tr></tbody></table>';
  renderTextPdf(root, { JsPDF: FakePdf, font: 'fixture' });
  expect(links).toHaveLength(1);
  expect(links[0].url).toBe('https://www.google.com/maps/search/?api=1&query=Riyadh');
  expect(links[0].width).toBeGreaterThan(0);
  expect(links[0].height).toBeGreaterThan(0);
});
