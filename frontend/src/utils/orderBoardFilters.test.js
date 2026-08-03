import {
  applyOrderBoardFilters,
  buildOrderFilterOptions,
  createOrderBoardFilters,
} from './orderBoardFilters';

const orders = [
  {
    id: '1',
    requestNumber: 'SO-1001',
    customerName: 'Ahmed',
    city: 'Riyadh',
    district: 'Olaya',
    status: 'scheduled',
    taskDate: '2026-06-22',
  },
  {
    id: '2',
    requestNumber: 'SO-1002',
    customerName: 'Sara',
    city: 'Riyadh',
    district: 'Malaz',
    status: 'in_transit',
    taskDate: '2026-06-23',
  },
  {
    id: '3',
    requestNumber: 'SO-1003',
    customerName: 'Fahad',
    city: 'Jeddah',
    district: 'Al Safa',
    status: 'pending',
    taskDate: '2026-06-24',
  },
];

describe('order board filters', () => {
  it('keeps all orders with the default filters', () => {
    expect(applyOrderBoardFilters(orders, createOrderBoardFilters())).toHaveLength(3);
  });

  it('filters weekly technician orders by selected task date', () => {
    const filters = {
      ...createOrderBoardFilters(),
      date: '2026-06-23',
    };

    expect(applyOrderBoardFilters(orders, filters).map((order) => order.id)).toEqual(['2']);
  });

  it('scopes district options to the selected city', () => {
    const filters = {
      ...createOrderBoardFilters(),
      city: 'riyadh',
    };

    expect(buildOrderFilterOptions(orders, filters).districts).toEqual(['Malaz', 'Olaya']);
  });

  it('groups Arabic and English city names under one filter value', () => {
    const mixedCityOrders = [
      ...orders,
      { id: '4', requestNumber: 'SO-1004', city: 'الرياض', district: 'النرجس', status: 'pending', taskDate: '2026-06-22' },
    ];
    const options = buildOrderFilterOptions(mixedCityOrders, createOrderBoardFilters());
    const filters = { ...createOrderBoardFilters(), city: 'riyadh' };

    expect(options.cities.find((city) => city.value === 'riyadh')?.label).toBe('الرياض');
    expect(applyOrderBoardFilters(mixedCityOrders, filters).map((order) => order.id)).toEqual(['1', '2', '4']);
  });
});
