import assert from 'node:assert/strict';
import { it } from 'node:test';
import { buildZamilFullSweepWindows, nextZamilFullSweepStep, selectAutomaticZamilRun } from '../../scripts/zamil-sync-policy.mjs';

const at = (iso) => Date.parse(iso);
const DAY = at('2027-01-02T08:00:00Z'); // 11:00 Riyadh, outside the quiet window

it('splits the full audit into monthly creation-date windows that overlap by one day', () => {
  const windows = buildZamilFullSweepWindows({ startDate: '2026-03-30', today: '2026-06-10' });
  assert.deepEqual(windows, [
    { from: '2026-03-30', to: '2026-04-01' },
    { from: '2026-04-01', to: '2026-05-01' },
    { from: '2026-05-01', to: '2026-06-01' },
    { from: '2026-06-01', to: '2026-06-10' },
  ]);
});

it('builds one window when the start is in the current month and rejects bad dates', () => {
  assert.deepEqual(buildZamilFullSweepWindows({ startDate: '2027-01-01', today: '2027-01-02' }), [{ from: '2027-01-01', to: '2027-01-02' }]);
  assert.throws(() => buildZamilFullSweepWindows({ startDate: 'x', today: '2027-01-02' }), /ZAMIL_FULL_SWEEP_DATES_INVALID/);
  assert.throws(() => buildZamilFullSweepWindows({ startDate: '2027-02-01', today: '2027-01-02' }), /ZAMIL_FULL_SWEEP_DATES_INVALID/);
});

const windows = buildZamilFullSweepWindows({ startDate: '2026-10-01', today: '2027-01-02' });
// 2026-10, 2026-11, 2026-12, 2027-01

it('starts a new sweep at the first window when there is no earlier sweep or the last one finished', () => {
  assert.deepEqual(nextZamilFullSweepStep({ windows, last: null }), { continueSweep: false, window: windows[0], index: 0, count: 4, final: false });
  const finished = { sweepId: 's1', from: windows[3].from, final: true, status: 'completed' };
  assert.equal(nextZamilFullSweepStep({ windows, last: finished }).continueSweep, false);
  assert.equal(nextZamilFullSweepStep({ windows, last: finished }).index, 0);
});

it('moves to the next window after a completed window and marks the last one final', () => {
  const step = nextZamilFullSweepStep({ windows, last: { sweepId: 's1', from: windows[1].from, final: false, status: 'completed' } });
  assert.deepEqual(step, { continueSweep: true, sweepId: 's1', window: windows[2], index: 2, count: 4, final: false });
  const last = nextZamilFullSweepStep({ windows, last: { sweepId: 's1', from: windows[2].from, final: false, status: 'completed' } });
  assert.equal(last.final, true);
  assert.equal(last.index, 3);
});

it('retries the same window after a failed or skipped window', () => {
  for (const status of ['failed', 'skipped']) {
    const step = nextZamilFullSweepStep({ windows, last: { sweepId: 's1', from: windows[1].from, final: false, status } });
    assert.equal(step.continueSweep, true);
    assert.equal(step.sweepId, 's1');
    assert.deepEqual(step.window, windows[1]);
  }
});

it('keeps the sweep going when the month rolls over between windows', () => {
  const later = buildZamilFullSweepWindows({ startDate: '2026-10-01', today: '2027-02-05' });
  const step = nextZamilFullSweepStep({ windows: later, last: { sweepId: 's1', from: '2027-01-01', final: true, status: 'completed' } });
  assert.equal(step.continueSweep, false);
  const mid = nextZamilFullSweepStep({ windows: later, last: { sweepId: 's1', from: '2026-12-01', final: false, status: 'completed' } });
  assert.deepEqual(mid.window, { from: '2027-01-01', to: '2027-02-01' });
  assert.equal(mid.final, false);
});

it('starts the next window soon after a completed window, even outside the quiet window', () => {
  const base = { nowMs: DAY, smartIntervalMinutes: 15, latestSmartAt: '2027-01-02T07:55:00Z', fullSyncIntervalHours: 24, latestFullCompletedAt: '2027-01-01T22:00:00Z' };
  assert.equal(selectAutomaticZamilRun({ ...base, latestFullAttemptAt: '2027-01-02T07:57:00Z', fullSweepContinues: true }), 'full');
  assert.equal(selectAutomaticZamilRun({ ...base, latestFullAttemptAt: '2027-01-02T07:59:30Z', fullSweepContinues: true }), null);
  // Without a sweep in progress the daytime rule still holds.
  assert.equal(selectAutomaticZamilRun({ ...base, latestFullAttemptAt: '2027-01-02T07:57:00Z' }), null);
  // A due Smart run still comes first.
  assert.equal(selectAutomaticZamilRun({ ...base, latestSmartAt: '2027-01-02T07:40:00Z', latestFullAttemptAt: '2027-01-02T07:57:00Z', fullSweepContinues: true }), 'smart');
});
