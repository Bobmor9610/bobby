import copy from './operationsWorkspaceCopy';

describe('operations workspace translations', () => {
  it('keeps the same top-level keys in Arabic and English', () => {
    expect(Object.keys(copy.ar).sort()).toEqual(Object.keys(copy.en).sort());
  });

  it.each([
    'assignmentUpdateError', 'statusUpdateError', 'monitoringExportError', 'mobileQuickHint',
    'orderDevicesTitle', 'serviceTitle', 'fullAuditTrail', 'quickStatusScheduled',
    'quickStatusInTransit', 'quickStatusCompleted', 'quickLinksTitle', 'weeklyLink',
  ])('defines non-empty translations for %s', (key) => {
    expect(copy.en[key]).toBeTruthy();
    expect(copy.ar[key]).toBeTruthy();
  });
});
