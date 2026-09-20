import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import SchoolCustomerSubmissions from './SchoolCustomerSubmissions';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: { getSchoolSubmissions: jest.fn(), submitSchool: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

async function renderSubmissions() {
  coreRepository.projects.getSchoolSubmissions.mockResolvedValue({ items: [], page: { total: 0 } });
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<SchoolCustomerSubmissions projectId={7} siteId={11} lang="en" />);
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  return { container, root };
}

function setValue(element, value) {
  const prototype = element instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
  Object.getOwnPropertyDescriptor(prototype, 'value').set.call(element, value);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

describe('SchoolCustomerSubmissions', () => {
  beforeEach(() => jest.clearAllMocks());

  it('clears sensitive complaint drafts when the customer cancels', async () => {
    const { container, root } = await renderSubmissions();
    const raiseComplaint = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Raise a complaint'));
    await act(async () => raiseComplaint.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    const phone = container.querySelector('input[type="tel"]');
    const details = container.querySelector('textarea');
    await act(async () => {
      setValue(phone, '+966500000000');
      setValue(details, 'Sensitive complaint details');
    });
    const cancel = Array.from(container.querySelectorAll('button')).find((button) => button.textContent === 'Cancel');
    await act(async () => cancel.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    const reopenComplaint = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Raise a complaint'));
    await act(async () => reopenComplaint.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    expect(container.querySelector('input[type="tel"]').value).toBe('');
    expect(container.querySelector('textarea').value).toBe('');
    await act(async () => root.unmount());
    container.remove();
  });

  it('clears sensitive complaint drafts after a successful submission', async () => {
    coreRepository.projects.submitSchool.mockResolvedValue({ complaintId: 91 });
    const { container, root } = await renderSubmissions();
    const raiseComplaint = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Raise a complaint'));
    await act(async () => raiseComplaint.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    await act(async () => {
      setValue(container.querySelector('input[type="tel"]'), '+966500000000');
      setValue(container.querySelector('textarea'), 'Sensitive complaint details');
    });
    await act(async () => {
      container.querySelector('form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const reopenComplaint = Array.from(container.querySelectorAll('button')).find((button) => button.textContent.includes('Raise a complaint'));
    await act(async () => reopenComplaint.dispatchEvent(new MouseEvent('click', { bubbles: true })));

    expect(container.querySelector('input[type="tel"]').value).toBe('');
    expect(container.querySelector('textarea').value).toBe('');
    await act(async () => root.unmount());
    container.remove();
  });
});
