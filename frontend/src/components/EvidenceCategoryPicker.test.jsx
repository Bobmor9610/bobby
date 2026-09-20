import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import EvidenceCategoryPicker from './EvidenceCategoryPicker';

global.IS_REACT_ACT_ENVIRONMENT = true;

it('offers issues and extra work as an Arabic evidence category', async () => {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);

  await act(async () => {
    root.render(<EvidenceCategoryPicker lang="ar" value="" onChange={() => {}} />);
  });

  const option = container.querySelector('option[value="issues_extra_work"]');
  expect(option).toBeTruthy();
  expect(option.textContent).toBe('مشاكل وأعمال إضافية');

  await act(async () => root.unmount());
  container.remove();
});
