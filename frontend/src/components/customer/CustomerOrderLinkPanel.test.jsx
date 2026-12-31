import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerOrderLinkPanel from './CustomerOrderLinkPanel';
import apiClient from '../../services/api';

jest.mock('../../services/api', () => ({ __esModule: true, default: { get: jest.fn(), post: jest.fn() } }));

it('requires explicit beneficiary confirmation and clears the issued link on revocation', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  const element = document.createElement('div');
  const root = createRoot(element);
  const recipient = '+966500000000';
  const revision = '1';
  const version = 'fixture-version';
  const validUntil = '2030-01-01T00:00:00Z';
  const path = '/customer-service/orders/7/access-link';
  const button = label => [...element.querySelectorAll('button')].find(b => b.textContent === label);
  const click = async label => act(async () => button(label).click());
  apiClient.get.mockResolvedValue({ data: { customerName: 'Fixture', contacts: [recipient], revision: '0' } });
  apiClient.post.mockResolvedValueOnce({ data: { version, revision, validUntil, path: '/customer/access#fixture' } })
    .mockResolvedValueOnce({ data: { revision: '2' } });
  try {
    await act(async () => root.render(<CustomerOrderLinkPanel order={{ id: 'ORD-7' }} lang="en" />));
    await click('Manage customer link');
    expect(apiClient.get).toHaveBeenCalledWith(path);
    const select = element.querySelector('select');
    await act(async () => {
      select.value = recipient;
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(button('Issue customer link').disabled).toBe(true);
    await act(async () => element.querySelector('input[type=checkbox]').click());
    await click('Issue customer link');
    expect(apiClient.post).toHaveBeenCalledWith(path, { customerName: 'Fixture', recipient, revision: '0', confirmed: true });
    expect(element.querySelector('input[readonly]').value).toBe(window.location.origin + '/customer/access#fixture');
    await click('Revoke link and session');
    await click('Confirm revocation');
    expect(apiClient.post).toHaveBeenCalledWith(path + '/revoke', { version, revision });
    expect(element.querySelector('input[readonly]')).toBeNull();
    expect(element.textContent).toContain('The link and its session were revoked.');
  } finally {
    await act(async () => root.unmount());
    global.IS_REACT_ACT_ENVIRONMENT = false;
  }
});
