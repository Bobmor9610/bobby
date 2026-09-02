import { calculateProjectProgress, customerSafeProjectSummary } from './projectProgress';

test('calculates independent school and accepted-equipment progress', () => {
  expect(calculateProjectProgress({ baselineSchools: 3, closedSchools: 1, baselineUnits: 8, acceptedUnits: 3 })).toEqual({
    schoolPercentage: 33.3,
    equipmentPercentage: 37.5,
  });
});

test('clamps invalid values and never derives accepted units from installed units', () => {
  expect(calculateProjectProgress({ baselineSchools: 0, closedSchools: 8, baselineUnits: 10, installedUnits: 10 })).toEqual({
    schoolPercentage: 0,
    equipmentPercentage: 0,
  });
  expect(calculateProjectProgress({ baselineSchools: 2, closedSchools: 9, baselineUnits: 4, acceptedUnits: 8 })).toEqual({
    schoolPercentage: 100,
    equipmentPercentage: 100,
  });
});

test('projects only customer-safe report fields', () => {
  const safe = customerSafeProjectSummary({
    project: { id: 7, code: 'SCH', name: 'Schools', internalNote: 'private' },
    schools: { baseline: 3, closed: 1 },
    equipment: { baseline: 8, accepted: 3 },
    internalNote: 'private', actorUserId: 99, technicianName: 'private', objectKey: 'private/key',
  });
  expect(safe).toEqual({
    project: { id: 7, code: 'SCH', name: 'Schools' },
    schools: { baseline: 3, closed: 1 },
    equipment: { baseline: 8, accepted: 3 },
    schoolPercentage: 33.3,
    equipmentPercentage: 37.5,
  });
  expect(JSON.stringify(safe)).not.toMatch(/internalNote|actorUserId|technicianName|objectKey|private/);
});
