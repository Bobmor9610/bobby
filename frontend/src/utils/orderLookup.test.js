import { canRunOrderLookup, rankOrderLookupResults } from './orderLookup';

describe('operations order lookup', () => {
  it('does not send broad one or two character searches to the server', () => {
    expect(canRunOrderLookup('')).toBe(false);
    expect(canRunOrderLookup(' S ')).toBe(false);
    expect(canRunOrderLookup('12')).toBe(false);
    expect(canRunOrderLookup('123')).toBe(true);
    expect(canRunOrderLookup('SO-9')).toBe(true);
  });

  it('places an exact operational reference before partial customer matches', () => {
    const results = [
      { id: 'customer', customerName: 'Customer SO-900' },
      { id: 'wo', externalWorkOrderId: 'WO-500' },
      { id: 'exact', externalOrderId: 'SO-900' },
    ];

    expect(rankOrderLookupResults(results, 'so-900').map((order) => order.id)).toEqual([
      'exact',
      'customer',
      'wo',
    ]);
  });
});
