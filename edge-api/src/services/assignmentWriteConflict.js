const REVIEW_REASONS = new Set([
  'INVALID_ASSIGNMENT_FACTS', 'ASSIGNMENT_POLICY_REQUIRES_REVIEW', 'MANAGER_OUTSIDE_POOL',
  'MANAGER_INELIGIBLE', 'CAPACITY_INCOMPLETE', 'INVALID_MANAGER_LIMITS',
  'DAILY_ORDER_LIMIT', 'DAILY_DEVICE_LIMIT',
]);
const RETRY_REASONS = new Set(['ASSIGNMENT_WRITE_BUSY', 'ASSIGNMENT_SNAPSHOT_STALE']);

// The adapter preserves PostgREST SQLSTATE and prefixes the database message.
// Unknown errors must retain their infrastructure/transaction failure semantics.
export function readAssignmentWriteConflict(error) {
  if (error?.code !== 'PT409') return null;
  const reasonCode = String(error?.message || '').match(/(?:^|: )([A-Z_]+)(?:\n|$)/)?.[1];
  if (!REVIEW_REASONS.has(reasonCode) && !RETRY_REASONS.has(reasonCode)) return null;
  return {reasonCode, retryable:RETRY_REASONS.has(reasonCode)};
}
