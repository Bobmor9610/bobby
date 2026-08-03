export const defaultAssignmentSettings = Object.freeze({
  enabled: false,
  executionMode: 'manual',
  automationIntervalMinutes: 15,
  runOnNewOrders: true,
  mode: 'excel_code',
  dateRange: 'today_tomorrow',
  smartCoverageEnabled: true,
  respectAreaAvailability: true,
  respectTeamAvailability: true,
  respectDailyCapacity: true,
  allowOverCapacityFallback: false,
  reviewUncertainMatches: true,
  strictness: 'balanced',
  priorityOrder: Object.freeze([
    'selected_city',
    'area_availability',
    'smart_coverage',
    'remaining_capacity',
    'lowest_load',
    'technician_availability',
  ]),
  lastAutomaticRunAt: '',
  lastAutomaticRunStatus: 'never',
  lastAutomaticRunError: '',
  lastAutomaticRunSummary: null,
  updatedAt: '',
});

export const assignmentDecisionOptionKeys = Object.freeze([
  'smartCoverageEnabled',
  'respectAreaAvailability',
  'respectTeamAvailability',
  'respectDailyCapacity',
  'allowOverCapacityFallback',
  'reviewUncertainMatches',
  'runOnNewOrders',
]);

export function normalizeAssignmentSettings(value = {}) {
  const source = value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  return {
    ...defaultAssignmentSettings,
    ...source,
    priorityOrder: Array.isArray(source.priorityOrder) && source.priorityOrder.length
      ? source.priorityOrder
      : defaultAssignmentSettings.priorityOrder,
  };
}
