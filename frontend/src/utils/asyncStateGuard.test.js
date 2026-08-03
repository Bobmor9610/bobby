import { createAsyncStateGuard } from './asyncStateGuard';

describe('async state guard', () => {
  it('allows the latest request when no mutation happened', () => {
    const guard = createAsyncStateGuard();
    expect(guard.canApply(guard.beginRequest())).toBe(true);
  });

  it('rejects an older request after a newer request starts', () => {
    const guard = createAsyncStateGuard();
    const older = guard.beginRequest();
    const newer = guard.beginRequest();
    expect(guard.canApply(older)).toBe(false);
    expect(guard.canApply(newer)).toBe(true);
  });

  it('rejects a response that started before a local mutation', () => {
    const guard = createAsyncStateGuard();
    const pollingRequest = guard.beginRequest();
    guard.markMutation();
    expect(guard.canApply(pollingRequest)).toBe(false);
    expect(guard.canApply(guard.beginRequest())).toBe(true);
  });
});
