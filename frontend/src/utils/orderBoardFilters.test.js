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
    technicianId: 'tech-1',
    technicianName: 'Ahmed Tech',
    installationDate: '2026-06-22',
    sourceChannel: 'zamil',
    priority: 'urgent',
    photos: [{ id: 'photo-1' }],
  },
  {
    id: '2',
    requestNumber: 'SO-1002',
    customerName: 'Sara',
    city: 'Riyadh',
    district: 'Malaz',
    status: 'in_transit',
    taskDate: '2026-06-23',
    deliveryDate: '2026-06-23',
    sourceChannel: 'manual',
    priority: 'high',
    photoCount: 2,
  },
  {
    id: '3',
    requestNumber: 'SO-1003',
    customerName: 'Fahad',
    city: 'Jeddah',
    district: 'Al Safa',
    status: 'pending',
    taskDate: '2026-06-24',
    technicianId: 'tech-3',
    technicianName: 'Fahad Tech',
    pickupDate: '2026-06-24',
    sourceChannel: 'zamil',
    priority: 'normal',
    photos: [],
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

  it('filters assigned and unassigned orders', () => {
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), assignment: 'assigned' }).map((order) => order.id)
    ).toEqual(['1', '3']);
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), assignment: 'unassigned' }).map((order) => order.id)
    ).toEqual(['2']);
  });

  it('uses the canonical service type for installation, delivery, and pickup filters', () => {
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), serviceType: 'installation' }).map((order) => order.id)
    ).toEqual(['1']);
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), serviceType: 'delivery' }).map((order) => order.id)
    ).toEqual(['2']);
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), serviceType: 'pickup' }).map((order) => order.id)
    ).toEqual(['3']);
  });

  it('filters by source and normalized priority', () => {
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), source: 'zamil' }).map((order) => order.id)
    ).toEqual(['1', '3']);
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), priority: 'urgent' }).map((order) => order.id)
    ).toEqual(['1']);
  });

  it('filters orders with and without proof photos', () => {
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), photos: 'with' }).map((order) => order.id)
    ).toEqual(['1', '2']);
    expect(
      applyOrderBoardFilters(orders, { ...createOrderBoardFilters(), photos: 'without' }).map((order) => order.id)
    ).toEqual(['3']);
  });

  it('uses readable technician names and exposes order sources as filter options', () => {
    const options = buildOrderFilterOptions(orders, createOrderBoardFilters());

    expect(options.technicians).toEqual(['Ahmed Tech', 'Fahad Tech']);
    expect(options.sources).toEqual(['manual', 'zamil']);
  });
});
