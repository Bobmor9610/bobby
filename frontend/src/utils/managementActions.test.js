import { mergeManagementActions, toManagementActions } from './managementActions';

test('maps manager keys to management action payloads', () => {
  expect(toManagementActions({ 10: { explanation: 'e', correctiveAction: 'c' }, x: { explanation: 'z' } })).toEqual([
    { managerTechnicianId: 10, explanation: 'e', correctiveAction: 'c' },
    { managerTechnicianId: null, explanation: 'z' },
  ]);
  expect(toManagementActions()).toEqual([]);
});

test('drops rows with no content', () => {
  expect(toManagementActions({ 10: { explanation: ' ', correctiveAction: '', responsiblePerson: '', followUpDate: '' }, 11: {} })).toEqual([]);
  expect(toManagementActions({ 10: { followUpDate: '2026-11-30' } })).toHaveLength(1);
});

describe('mergeManagementActions', () => {
  const saved = [{ managerTechnicianId: 10, explanation: 'saved' }];
  test('saved only', () => expect(mergeManagementActions(saved, {})).toEqual(saved));
  test('live only', () => expect(mergeManagementActions([], { 10: { explanation: 'live' } })).toEqual([{ managerTechnicianId: 10, explanation: 'live' }]));
  test('live wins for the same manager', () => expect(mergeManagementActions(saved, { 10: { explanation: 'live' } })).toEqual([{ managerTechnicianId: 10, explanation: 'live' }]));
  test('blank live does not override saved', () => expect(mergeManagementActions(saved, { 10: { explanation: ' ' } })).toEqual(saved));
  test('different managers are both kept', () => expect(mergeManagementActions(saved, { 11: { explanation: 'live' } })).toEqual([...saved, { managerTechnicianId: 11, explanation: 'live' }]));
});
