const mockWarehouseReceiptUpdate = jest.fn();

jest.mock('./operationsApi', () => ({
  createRemoteOperationsApi: () => ({
    updateTechnicianWarehouseReceipt: (...args) => mockWarehouseReceiptUpdate(...args),
  }),
}));

const { operationsService } = require('./api');

test('the public operations facade persists and maps a technician warehouse receipt update', async () => {
  mockWarehouseReceiptUpdate.mockResolvedValue({
    data: {
      order: {
        id: 41,
        request_number: 'SO-41',
        warehouse_received_at: '2026-08-23T14:00:00.000Z',
      },
    },
  });

  await expect(operationsService.updateTechnicianWarehouseReceipt(41, true)).resolves.toEqual({
    data: {
      order: expect.objectContaining({
        id: 41,
        requestNumber: 'SO-41',
        warehouseReceivedAt: '2026-08-23T14:00:00.000Z',
      }),
    },
  });
  expect(mockWarehouseReceiptUpdate).toHaveBeenCalledWith(41, true);
});
