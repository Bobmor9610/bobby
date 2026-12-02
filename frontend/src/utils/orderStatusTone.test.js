import { ORDER_STATUS_TONES, internalStatusTone, orderStatusTone, zamilStatusTone } from './orderStatusTone';
import { getOrderDisplayStatus } from './internalOrders';

describe('zamilStatusTone', () => {
  test.each([
    ['Completed', 'ok'],
    ['Canceled', 'bad'], ['Cancelled', 'bad'],
    ['Scheduled', 'info'], ['Assigned', 'info'], ['Ready To Pickup', 'info'], ['Pick Up Requested', 'info'], ['Shipped', 'info'], ['Installed', 'info'],
    ['Return Request', 'warn'], ['Waiting', 'warn'], ['Rescheduled', 'warn'], ['Pending confirmation', 'warn'],
    ['  pending   CONFIRMATION ', 'warn'], ['ready_to_pickup', 'info'],
    ['Not Completed', 'neutral'], ['Uncompleted Delivery Only', 'neutral'], ['Something new', 'neutral'], ['', 'neutral'],
  ])('%s -> %s', (status, tone) => expect(zamilStatusTone(status)).toBe(tone));
});

describe('orderStatusTone follows the status the label shows', () => {
  test.each([
    [{ status: 'canceled', zamilStatus: 'Scheduled' }, 'info'],
    [{ status: 'pending', zamilStatus: 'Completed' }, 'ok'],
    [{ status: 'scheduled', zamilStatus: 'Canceled' }, 'bad'],
    [{ status: 'completed' }, 'ok'],
    [{ status: 'canceled' }, 'bad'],
    [{ status: 'pending' }, 'neutral'],
    [{ status: 'in_transit' }, 'info'],
    [{ status: 'rescheduled' }, 'warn'],
    [{ status: 'scheduled', returnPhase: 'open' }, 'warn'],
    [{ status: 'scheduled', zamilStatus: 'Check shipment' }, 'warn'],
    [{ status: 'mystery' }, 'neutral'],
  ])('%j -> %s', (order, tone) => expect(orderStatusTone(order)).toBe(tone));

  test('a canceled internal status never colours a chip labelled with a non-canceled Zamil status red', () => {
    const order = { status: 'canceled', zamilStatus: 'Scheduled' };
    expect(getOrderDisplayStatus(order, 'en')).toBe('Scheduled');
    expect(orderStatusTone(order)).not.toBe('bad');
  });

  test('every tone is one of the five map groups', () => {
    ['pending', 'scheduled', 'completed', 'canceled', 'suspended', 'delayed', 'x'].forEach((status) => {
      expect(ORDER_STATUS_TONES).toContain(internalStatusTone(status));
    });
  });
});
