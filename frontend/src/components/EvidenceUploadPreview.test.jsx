import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EvidenceUploadPreview from './EvidenceUploadPreview';

global.IS_REACT_ACT_ENVIRONMENT = true;
URL.createObjectURL = jest.fn(() => 'blob:preview');
URL.revokeObjectURL = jest.fn();

function makeFile(name, type) {
  return new File(['x'], name, { type });
}

it('renders one preview tile per pending file and calls onRemove with its index', async () => {
  const onRemove = jest.fn();
  const files = [makeFile('a.jpg', 'image/jpeg'), makeFile('b.pdf', 'application/pdf')];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<EvidenceUploadPreview files={files} lang="en" onRemove={onRemove} />); });
  expect(container.querySelectorAll('.evidence-upload-preview-tile')).toHaveLength(2);
  expect(container.textContent).toContain('b.pdf');
  const [, removeSecond] = container.querySelectorAll('.evidence-upload-preview-remove');
  await act(async () => { removeSecond.click(); });
  expect(onRemove).toHaveBeenCalledWith(1);
  await act(async () => root.unmount());
  container.remove();
});

it('shows a progress bar only while uploadProgress is a number', async () => {
  const files = [makeFile('a.jpg', 'image/jpeg')];
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(<EvidenceUploadPreview files={files} lang="en" onRemove={() => {}} uploadProgress={null} />); });
  expect(container.querySelector('progress')).toBeFalsy();
  await act(async () => { root.render(<EvidenceUploadPreview files={files} lang="en" onRemove={() => {}} uploadProgress={42} />); });
  expect(container.querySelector('progress').value).toBe(42);
  await act(async () => root.unmount());
  container.remove();
});
