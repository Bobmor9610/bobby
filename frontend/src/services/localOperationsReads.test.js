import { createLocalOperationsReads } from './localOperationsReads';

const orders = [
  {
    id: 7,
    requestNumber: '65915767731',
    soId: '65915767731',
    phone: '0501234567',
    customerName: 'Customer',
  },
];

function service() {
  return createLocalOperationsReads({
    delay: async (value) => value,
    getState: () => ({ orders }),
    readState: () => ({ orders }),
    normalizeSaudiPhoneNumber: (value) => {
      const digits = String(value || '').replace(/\D/g, '').replace(/^966/, '0');
      return digits.length === 9 && digits.startsWith('5') ? `0${digits}` : digits;
    },
    sortOrders: (value) => value,
  });
}

test('finds a numeric SO ID without classifying it only as a phone', async () => {
  const result = await service().getCustomerFile({ q: '65915767731' });
  expect(result.data.orders).toHaveLength(1);
  expect(result.data.orders[0].id).toBe(7);
});

test('finds the same customer using an international Saudi mobile', async () => {
  const result = await service().getCustomerFile({ q: '+966501234567' });
  expect(result.data.orders).toHaveLength(1);
  expect(result.data.phone).toBe('0501234567');
});
