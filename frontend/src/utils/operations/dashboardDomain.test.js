import {
  buildCityInsights,
  compareOrdersByOperationsRegion,
  getOrderRegionKey,
  getRegionByCity,
  shiftDateString,
} from './dashboardDomain';

describe('dashboard operations domain', () => {
  it.each([
    ['الخبر', 'east'],
    ['Khobar', 'east'],
    ['جده', 'west'],
    ['أبها', 'south'],
    ['الخرج', 'central'],
  ])('maps %s to the %s region', (city, regionKey) => {
    expect(getRegionByCity(city)?.key).toBe(regionKey);
    expect(getOrderRegionKey({ city })).toBe(regionKey);
  });

  it('keeps unknown cities after known regions and sorts equal locations by newest update', () => {
    const orders = [
      { id: 'unknown', city: 'Unknown' },
      { id: 'west', city: 'جدة' },
      { id: 'east-old', city: 'الدمام', updatedAt: '2026-07-01' },
      { id: 'east-new', city: 'Dammam', updatedAt: '2026-07-02' },
    ].sort(compareOrdersByOperationsRegion);
    expect(orders.map((order) => order.id)).toEqual(['east-new', 'east-old', 'west', 'unknown']);
  });

  it('builds city totals while excluding both cancellation spellings from active orders', () => {
    const insights = buildCityInsights([
      { city: 'الرياض', status: 'scheduled', taskDate: '2026-07-02', acCount: 2 },
      { city: 'الرياض', status: 'cancelled', taskDate: '2026-07-03', acCount: 1 },
      { city: 'جدة', status: 'completed', taskDate: '2026-07-02', acCount: 4 },
    ], '2026-07-02', '2026-07-03');

    expect(insights[0]).toMatchObject({ city: 'الرياض', totalOrders: 2, activeOrders: 1, todayOrders: 1, tomorrowOrders: 1, totalDevices: 3 });
    expect(insights[1]).toMatchObject({ city: 'جدة', totalOrders: 1, activeOrders: 0, totalDevices: 4 });
  });

  it('shifts calendar dates across year boundaries', () => {
    expect(shiftDateString('2026-12-31', 1)).toBe('2027-01-01');
  });
});
