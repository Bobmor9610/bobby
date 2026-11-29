import { routeStatusMove } from '../utils/dashboardStatusMove';

describe('dashboard status move routing', () => {
  const orders = [{ id: 7 }, { id: 8 }];

  test('a canceled target opens the cancel dialog and never calls updateStatus', async () => {
    const updateStatus = jest.fn();
    const onCancelOrder = jest.fn();
    await routeStatusMove({ orderId: '7', targetStatus: 'canceled', orders, onCancelOrder, updateStatus });
    expect(updateStatus).not.toHaveBeenCalled();
    expect(onCancelOrder).toHaveBeenCalledWith(orders[0]);
  });

  test('an unknown order id still never sends a bare cancel', async () => {
    const updateStatus = jest.fn();
    await routeStatusMove({ orderId: 99, targetStatus: 'canceled', orders, onCancelOrder: jest.fn(), updateStatus });
    expect(updateStatus).not.toHaveBeenCalled();
  });

  test('other targets still call updateStatus', async () => {
    const updateStatus = jest.fn().mockResolvedValue({ order: { id: 7 } });
    const onCancelOrder = jest.fn();
    const out = await routeStatusMove({ orderId: 7, targetStatus: 'scheduled', orders, onCancelOrder, updateStatus });
    expect(updateStatus).toHaveBeenCalledWith(7, 'scheduled');
    expect(onCancelOrder).not.toHaveBeenCalled();
    expect(out.result).toEqual({ order: { id: 7 } });
  });
});
