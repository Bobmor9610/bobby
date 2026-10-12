import React, { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import useEndOfDayReport from './useEndOfDayReport';

const emptyCarryForward = { total: 0, items: [], hasMore: false, nextCursor: '' };

function Probe({ operationalDate, onValue }) {
  const value = useEndOfDayReport({ operationalDate });
  useEffect(() => onValue(value), [onValue, value]);
  return null;
}

describe('useEndOfDayReport', () => {
  let host;
  let root;

  beforeEach(() => {
    window.IS_REACT_ACT_ENVIRONMENT = true;
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
  });

  afterEach(() => {
    act(() => root.unmount());
    host.remove();
    jest.restoreAllMocks();
  });

  test('ignores an aborted stale date response', async () => {
    const pending = [];
    jest.spyOn(coreRepository.operations, 'getDailyReport').mockImplementation((params, config) => new Promise((resolve) => pending.push({ params, signal: config.signal, resolve })));
    let current;
    const onValue = (value) => { current = value; };
    await act(async () => { root.render(<Probe operationalDate="2026-10-11" onValue={onValue} />); });
    await act(async () => { root.render(<Probe operationalDate="2026-10-12" onValue={onValue} />); });
    expect(pending[0].signal.aborted).toBe(true);
    await act(async () => {
      pending[1].resolve({ operationalDate: '2026-10-12', carryForward: { ...emptyCarryForward } });
      pending[0].resolve({ operationalDate: '2026-10-11', carryForward: { ...emptyCarryForward } });
      await Promise.resolve();
    });
    expect(current.report.operationalDate).toBe('2026-10-12');
  });

  test('forwards the frozen fingerprint, optional actions, and idempotency key exactly', async () => {
    jest.spyOn(coreRepository.operations, 'getDailyReport').mockResolvedValue({ reportFingerprint: 'a'.repeat(64), carryForward: emptyCarryForward });
    const close = jest.spyOn(coreRepository.operations, 'createEndOfDaySnapshot').mockResolvedValue({ snapshot: { id: 1 } });
    let current;
    await act(async () => {
      root.render(<Probe operationalDate="2026-10-12" onValue={(value) => { current = value; }} />);
      await Promise.resolve();
      await Promise.resolve();
    });
    const actions = [{ managerTechnicianId: 10, explanation: '', correctiveAction: 'Review', responsiblePerson: '', followUpDate: null }];
    await act(async () => current.closeDay({ title: 'Close', managementActions: actions, idempotencyKey: '11111111-1111-4111-8111-111111111111' }));
    expect(close).toHaveBeenCalledWith({ operationalDate: '2026-10-12', title: 'Close', reportFingerprint: 'a'.repeat(64), managementActions: actions }, { idempotencyKey: '11111111-1111-4111-8111-111111111111' });
  });
});
