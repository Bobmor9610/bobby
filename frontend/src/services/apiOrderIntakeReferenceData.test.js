const mockGetOrderIntakeReferenceData = jest.fn();
const mockGetAdminDeviceCatalog = jest.fn();
const mockUpdateAdminDeviceCatalog = jest.fn();

jest.mock('./operationsApi', () => ({
  createRemoteOperationsApi: () => ({
    getOrderIntakeReferenceData: (...args) => mockGetOrderIntakeReferenceData(...args),
    getAdminDeviceCatalog: (...args) => mockGetAdminDeviceCatalog(...args),
    updateAdminDeviceCatalog: (...args) => mockUpdateAdminDeviceCatalog(...args),
  }),
}));

const { operationsService } = require('./api');

test('the public operations facade exposes order-intake reference data', async () => {
  const signal = new AbortController().signal;
  mockGetOrderIntakeReferenceData.mockResolvedValue({
    data: {
      cities: [{ key: 'riyadh', labelAr: 'الرياض' }],
      orderSources: [{ key: 'customer_service', labelAr: 'خدمة العملاء' }],
    },
  });

  await expect(operationsService.getOrderIntakeReferenceData({ signal })).resolves.toEqual({
    data: expect.objectContaining({
      cities: expect.any(Array),
      orderSources: expect.any(Array),
    }),
  });
  expect(mockGetOrderIntakeReferenceData).toHaveBeenCalledWith({ signal });
});

test('the public operations facade exposes the shared admin device catalog commands', async () => {
  const catalog = { deviceTypes: [{ key: 'split', active: true }] };
  mockGetAdminDeviceCatalog.mockResolvedValue({ data: catalog });
  mockUpdateAdminDeviceCatalog.mockResolvedValue({ data: catalog });

  await expect(operationsService.getAdminDeviceCatalog()).resolves.toEqual({ data: catalog });
  await expect(operationsService.updateAdminDeviceCatalog(catalog)).resolves.toEqual({ data: catalog });
  expect(mockGetAdminDeviceCatalog).toHaveBeenCalledWith({});
  expect(mockUpdateAdminDeviceCatalog).toHaveBeenCalledWith(catalog, {});
});
