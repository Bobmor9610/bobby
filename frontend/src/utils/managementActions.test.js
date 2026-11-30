import { toManagementActions } from './managementActions';

test('maps manager keys to management action payloads', () => {
  expect(toManagementActions({ 10: { explanation: 'e', correctiveAction: 'c' }, x: { explanation: 'z' } })).toEqual([
    { managerTechnicianId: 10, explanation: 'e', correctiveAction: 'c' },
    { managerTechnicianId: null, explanation: 'z' },
  ]);
  expect(toManagementActions()).toEqual([]);
});
