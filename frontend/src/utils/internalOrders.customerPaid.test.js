import { formatOrderSourceLabel } from './internalOrders';

test('the paid installation source is labelled without the order source catalog', () => {
  expect(formatOrderSourceLabel({ orderSourceCode: 'customer_paid', source: 'customer_paid' }, 'ar')).toBe('تركيب مدفوع');
  expect(formatOrderSourceLabel('customer_paid', 'en')).toBe('Paid installation');
});
