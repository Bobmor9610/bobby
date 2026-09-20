import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EvidenceGallery from './EvidenceGallery';

global.IS_REACT_ACT_ENVIRONMENT = true;

const items = [
  { id: 1, fileName: 'before.jpg', contentType: 'image/jpeg', url: '/evidence/1' },
  { id: 2, fileName: 'after.png', contentType: 'image/png', url: '/evidence/2' },
  { id: 3, fileName: 'report.pdf', contentType: 'application/pdf', url: '/evidence/3' },
];

function render(props) {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  return { container, root };
}

it('renders images as clickable thumbnails and PDFs as a separate document card', async () => {
  const { container, root } = render();
  await act(async () => { root.render(<EvidenceGallery items={items} lang="en" />); });
  expect(container.querySelectorAll('.evidence-gallery-grid img')).toHaveLength(2);
  expect(container.textContent).toContain('report.pdf');
  expect(container.querySelector('a[href="/evidence/3"]')).toBeTruthy();
  await act(async () => root.unmount());
  container.remove();
});

it('opens a lightbox on thumbnail click and navigates between images', async () => {
  const { container, root } = render();
  await act(async () => { root.render(<EvidenceGallery items={items} lang="en" />); });
  const [firstThumb] = container.querySelectorAll('.evidence-gallery-grid button');
  await act(async () => { firstThumb.click(); });
  expect(container.querySelector('.evidence-gallery-lightbox')).toBeTruthy();
  expect(container.querySelector('.evidence-gallery-lightbox img').src).toContain('/evidence/1');
  const nextButton = container.querySelector('.evidence-gallery-lightbox [aria-label="Next"]');
  await act(async () => { nextButton.click(); });
  expect(container.querySelector('.evidence-gallery-lightbox img').src).toContain('/evidence/2');
  const closeButton = container.querySelector('.evidence-gallery-lightbox [aria-label="Close"]');
  await act(async () => { closeButton.click(); });
  expect(container.querySelector('.evidence-gallery-lightbox')).toBeFalsy();
  await act(async () => root.unmount());
  container.remove();
});

it('shows a category badge when the item carries one', async () => {
  const { container, root } = render();
  await act(async () => {
    root.render(<EvidenceGallery items={[{ ...items[0], category: 'serial_number' }, items[1]]} lang="en" />);
  });
  expect(container.querySelector('.evidence-gallery-category').textContent).toBe('Serial number');
  expect(container.querySelectorAll('.evidence-gallery-category')).toHaveLength(1);
  await act(async () => root.unmount());
  container.remove();
});

it('shows the Arabic issues and extra work category label', async () => {
  const { container, root } = render();
  await act(async () => {
    root.render(<EvidenceGallery items={[{ ...items[0], category: 'issues_extra_work' }]} lang="ar" />);
  });
  expect(container.querySelector('.evidence-gallery-category').textContent).toBe('مشاكل وأعمال إضافية');
  await act(async () => root.unmount());
  container.remove();
});

it('shows a visibility toggle only when onChangeVisibility is provided', async () => {
  const onChangeVisibility = jest.fn();
  const { container, root } = render();
  await act(async () => {
    root.render(<EvidenceGallery items={[{ ...items[0], visibility: 'internal' }]} lang="en" onChangeVisibility={onChangeVisibility} />);
  });
  const toggle = container.querySelector('[data-testid="evidence-visibility-toggle-1"]');
  expect(toggle).toBeTruthy();
  await act(async () => { toggle.click(); });
  expect(onChangeVisibility).toHaveBeenCalledWith(1, 'client');
  await act(async () => root.unmount());
  container.remove();

  const { container: containerWithout, root: rootWithout } = render();
  await act(async () => { rootWithout.render(<EvidenceGallery items={items} lang="en" />); });
  expect(containerWithout.querySelector('[data-testid^="evidence-visibility-toggle-"]')).toBeFalsy();
  await act(async () => rootWithout.unmount());
  containerWithout.remove();
});
