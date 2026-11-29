import assert from 'node:assert/strict';
import { it } from 'node:test';
import { isZamilQuietHour, resolveZamilSyncMode, selectAutomaticZamilRun, zamilOldHistoryBackfillDue, zamilOrderInActiveWindow } from '../../scripts/zamil-sync-policy.mjs';

const at = (iso) => Date.parse(iso);
const NIGHT = at('2026-11-08T00:00:00Z'); // 03:00 Riyadh
const DAY = at('2026-11-08T08:00:00Z'); // 11:00 Riyadh
const mode = (nowMs, latestFullStartedAt, extra = {}) => resolveZamilSyncMode({ trigger: 'automatic', nowMs, latestFullStartedAt, fullSyncIntervalHours: 24, ...extra });

it('treats 01:00 to 05:00 Riyadh as the quiet window', () => {
  assert.equal(isZamilQuietHour(at('2026-11-07T21:59:59Z')), false);
  assert.equal(isZamilQuietHour(at('2026-11-07T22:00:00Z')), true);
  assert.equal(isZamilQuietHour(at('2026-11-08T01:59:59Z')), true);
  assert.equal(isZamilQuietHour(at('2026-11-08T02:00:00Z')), false);
});

it('runs the automatic full audit at night, not as soon as 24 hours pass', () => {
  assert.equal(mode(DAY, '2026-11-07T07:00:00Z'), 'smart');
  assert.equal(mode(NIGHT, '2026-11-07T07:00:00Z'), 'full');
});

it('does not repeat the full audit within the same night', () => {
  assert.equal(mode(NIGHT, '2026-11-07T23:00:00Z'), 'smart');
});

it('catches up in daytime if the night run was missed for too long', () => {
  assert.equal(mode(DAY, '2026-11-06T07:00:00Z'), 'full');
});

it('still lets an operator request a mode explicitly and keeps refresh bounded', () => {
  assert.equal(mode(DAY, '2026-11-07T07:00:00Z', { requestedMode: 'full' }), 'full');
  assert.equal(mode(NIGHT, '2026-11-01T07:00:00Z', { trigger: 'manual' }), 'smart');
});

it('runs a full audit when none has ever completed', () => {
  assert.equal(mode(DAY, ''), 'full');
});

it('prioritizes due Smart independently of a recent Full attempt', () => {
  assert.equal(selectAutomaticZamilRun({
    nowMs: NIGHT, smartIntervalMinutes: 15, latestSmartAt: '2026-11-07T23:45:00Z',
    latestFullAttemptAt: '2026-11-07T23:59:00Z', fullSyncIntervalHours: 24,
  }), 'smart');
});

it('allows due Full between Smart runs and backs off after a failed Full', () => {
  const schedule = {
    nowMs: NIGHT, smartIntervalMinutes: 15, latestSmartAt: '2026-11-07T23:59:00Z',
    fullSyncIntervalHours: 24,
  };
  assert.equal(selectAutomaticZamilRun(schedule), 'full');
  assert.equal(selectAutomaticZamilRun({ ...schedule, latestFullAttemptAt: '2026-11-07T23:55:00Z' }), null);
});

it('backfills only old closed orders with no history, only at night', () => {
  const old = { status: 'completed', completed_at: '2020-01-01', zamil_history_json: {} };
  assert.equal(zamilOrderInActiveWindow(old, NIGHT), false);
  assert.equal(zamilOldHistoryBackfillDue(old, NIGHT), true);
  assert.equal(zamilOldHistoryBackfillDue(old, DAY), false);
  assert.equal(zamilOldHistoryBackfillDue({ ...old, zamil_history_json: { version: 1 } }, NIGHT), false);
});
