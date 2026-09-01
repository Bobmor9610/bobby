import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerFilePage from './CustomerFilePage';

const mockGetCustomerFileByPhone = jest.fn();
const mockListComplaints = jest.fn();
const mockListOrders = jest.fn();

jest.mock('react-router-dom', () => ({ useParams: () => ({ phone: '0500000000' }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('../repositories/customerServiceRepository', () => ({
  __esModule: true,
  default: {
    getCustomerFileByPhone: (...args) => mockGetCustomerFileByPhone(...args),
    listComplaints: (...args) => mockListComplaints(...args),
    listOrders: (...args) => mockListOrders(...args),
  },
}));

it('loads only the bounded customer-file endpoint instead of global order and complaint lists', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  mockGetCustomerFileByPhone.mockResolvedValue({
    phone: '0500000000', profile: { customerName: 'Client' }, orders: [], complaints: [],
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);

  await act(async () => root.render(<CustomerFilePage />));

  expect(mockGetCustomerFileByPhone).toHaveBeenCalledWith('0500000000');
  expect(mockListComplaints).not.toHaveBeenCalled();
  expect(mockListOrders).not.toHaveBeenCalled();
  expect(container.textContent).toContain('Client');
  await act(async () => root.unmount()); container.remove();
  global.IS_REACT_ACT_ENVIRONMENT = false;
});
