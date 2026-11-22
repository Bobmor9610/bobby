import fs from 'fs';
import path from 'path';
import { getAvailableQuickActions } from './TechnicianWorkspace';

jest.mock('react-router-dom', () => {
  const { TextDecoder, TextEncoder } = jest.requireActual('util');
  Object.assign(global, { TextDecoder, TextEncoder });
  return jest.requireActual('react-router');
});

// Owner decision 2026-11-12: technicians can neither request nor perform rescheduling.
describe('technician quick actions', () => {
  test.each(['pending', 'scheduled', 'in_transit', 'suspended', 'rescheduled', 'completed', 'canceled', ''])(
    'never offers rescheduling for status "%s"',
    (status) => {
      const values = getAvailableQuickActions({ status }).map((action) => action.value);
      expect(values).not.toContain('rescheduled');
      expect(values).not.toContain('suspended');
    }
  );

  test('still offers starting the route to a scheduled order', () => {
    expect(getAvailableQuickActions({ status: 'scheduled' }).map((action) => action.value)).toEqual(['in_transit']);
  });

  test('the workspace has no reschedule label or action left', () => {
    const source = fs.readFileSync(path.join(__dirname, 'TechnicianWorkspace.jsx'), 'utf8');
    expect(source).not.toContain("labelKey: 'reschedule'");
    expect(source).not.toContain("value: 'rescheduled'");
    expect(source).not.toContain('Request reschedule');
  });
});
