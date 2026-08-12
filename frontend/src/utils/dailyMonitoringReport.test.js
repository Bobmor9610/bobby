import {
  buildDailyMonitoringReportPayload,
  buildMonitoringDetailedOrderHeader,
  buildMonitoringDetailedOrderRow,
} from './dailyMonitoringReport';

describe('buildDailyMonitoringReportPayload', () => {
  it('builds an exportable empty report instead of failing when the day has no tasks', () => {
    const payload = buildDailyMonitoringReportPayload({
      orders: [],
      technicians: [],
      operationalDate: '2026-07-11',
      lang: 'ar',
    });

    expect(payload.fileDate).toBe('2026-07-11');
    expect(payload.dayOrders).toEqual([]);
    expect(payload.kpi.totalToday).toBe(0);
    expect(payload.labels.noOrders).toBeTruthy();
  });

  it('uses technicianName consistently for technician report rows', () => {
    const payload = buildDailyMonitoringReportPayload({
      operationalDate: '2026-07-11',
      lang: 'en',
      technicians: [{ id: 7, name: 'Team Riyadh' }],
      orders: [
        {
          id: 'ord-1',
          status: 'scheduled',
          technicianId: 7,
          scheduledDate: '2026-07-11',
          customerName: 'Customer',
        },
      ],
    });

    expect(payload.technicianRows).toHaveLength(1);
    expect(payload.technicianRows[0].technicianName).toBe('Team Riyadh');
  });

  it('exports the canonical service type separately in monitoring rows', () => {
    const order = {
      installationDate: '2026-08-11',
      externalStatus: 'Delivered',
      workType: 'Delivery',
      deliveryType: 'standard',
      serviceSummary: '2x Split AC',
    };
    const header = buildMonitoringDetailedOrderHeader('ar');
    const row = buildMonitoringDetailedOrderRow(order, 'ar');

    expect(row).toHaveLength(header.length);
    expect(row[header.indexOf('نوع الخدمة')]).toBe('تركيب');
    expect(row[header.indexOf('نوع التوصيل')]).toBe('standard');
    expect(row[header.indexOf('ملخص الخدمة')]).toBe('2x Split AC');
  });

  it('keeps internal and provider statuses distinct in monitoring exports', () => {
    const order = {
      status: 'scheduled',
      externalStatus: 'Ready To Pickup',
      returnDeadline: '2026-08-15',
    };
    const header = buildMonitoringDetailedOrderHeader('en');
    const row = buildMonitoringDetailedOrderRow(order, 'en');

    expect(row[header.indexOf('Internal Status')]).toBe('scheduled');
    expect(row[header.indexOf('External Status')]).toBe('Ready To Pickup');
    expect(row[header.indexOf('Display Status')]).toBe('Ready To Pickup');
    expect(row[header.indexOf('Return Deadline')]).toBe('2026-08-15');
  });
});
