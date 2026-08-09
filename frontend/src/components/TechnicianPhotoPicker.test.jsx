import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianPhotoPicker from './TechnicianPhotoPicker';

test('offers camera capture and a gallery picker without forcing capture', () => {
  window.IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div');
  const root = createRoot(host);
  const onSelect = jest.fn();

  act(() => {
    root.render(
      <TechnicianPhotoPicker
        cameraLabel="Take photo"
        galleryLabel="Choose from gallery"
        onSelect={onSelect}
      />
    );
  });

  const camera = host.querySelector('[data-photo-source="camera"]');
  const gallery = host.querySelector('[data-photo-source="gallery"]');
  expect(camera.getAttribute('capture')).toBe('environment');
  expect(gallery.hasAttribute('capture')).toBe(false);
  expect(camera.getAttribute('accept')).toBe('image/*');
  expect(gallery.getAttribute('accept')).toBe('image/*');

  const image = new File(['proof'], 'proof.jpg', { type: 'image/jpeg' });
  Object.defineProperty(gallery, 'files', { configurable: true, value: [image] });
  act(() => gallery.dispatchEvent(new Event('change', { bubbles: true })));
  expect(onSelect).toHaveBeenCalledWith(image);

  act(() => root.unmount());
});
