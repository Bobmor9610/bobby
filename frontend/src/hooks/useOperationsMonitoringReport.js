import { useMemo } from 'react';
import { buildDailyMonitoringReportPayload } from '../utils/dailyMonitoringReport';

export default function useOperationsMonitoringReport({ orders, technicians, operationalDate, lang }) {
  return useMemo(
    () =>
      buildDailyMonitoringReportPayload({
        orders,
        technicians,
        operationalDate,
        lang,
      }),
    [lang, operationalDate, orders, technicians]
  );
}
