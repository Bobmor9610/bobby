import { getClosureMonitorFlags } from './ClosureMonitorPage';

test('flags orders marked completed without an OTP and long-waiting requests', () => {
  const now = Date.parse('2026-10-31T12:00:00Z');
  expect(getClosureMonitorFlags({ status: 'completed', zamilCloseRequestedAt: '2026-10-31T11:30:00Z' }, now))
    .toEqual({ completedWithoutOtp: true, stale: false });
  expect(getClosureMonitorFlags({ status: 'in_transit', zamilCloseRequestedAt: '2026-10-31T08:00:00Z' }, now))
    .toEqual({ completedWithoutOtp: false, stale: true });
  expect(getClosureMonitorFlags({ status: 'in_transit' }, now)).toEqual({ completedWithoutOtp: false, stale: false });
});
