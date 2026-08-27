import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import TechnicianTeamManagement from './TechnicianTeamManagement';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { technicians: { getTeamSummary: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('TechnicianTeamManagement', () => {
  beforeEach(() => jest.clearAllMocks());

  test('uses one server summary and links counts back to submitted filters', async () => {
    const navigate = jest.fn();
    coreRepository.technicians.getTeamSummary.mockResolvedValue({ members: [{ technicianId: 8, teamRole: 'member', name: 'فني 8', activeOrderCount: 3, followUpOrderCount: 1, projectSiteCount: 2 }] });
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<TechnicianTeamManagement lang="ar" navigate={navigate} />); await Promise.resolve(); });
    expect(coreRepository.technicians.getTeamSummary).toHaveBeenCalledTimes(1);
    expect(coreRepository.technicians.getTeamSummary.mock.calls[0][0].signal).toBeInstanceOf(AbortSignal);
    const ordinaryButton = [...container.querySelectorAll('button')].find((button) => button.textContent.includes('الطلبات العادية'));
    await act(async () => ordinaryButton.click());
    expect(navigate).toHaveBeenCalledWith('/technician?technicianId=8');
    await act(async () => root.unmount()); container.remove();
  });

  test('retains visible members when an explicit refresh fails and offers retry', async () => {
    coreRepository.technicians.getTeamSummary
      .mockResolvedValueOnce({ members: [{ technicianId: 9, teamRole: 'member', name: 'Visible member', activeOrderCount: 1 }] })
      .mockRejectedValueOnce(new Error('offline'));
    const container = document.createElement('div'); document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(<TechnicianTeamManagement lang="en" navigate={jest.fn()} />); await Promise.resolve(); });
    const refresh = container.querySelector('button[aria-label="Retry"]');
    await act(async () => { refresh.click(); await Promise.resolve(); });
    expect(container.textContent).toContain('Visible member');
    expect(container.textContent).toContain('offline');
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    await act(async () => root.unmount()); container.remove();
  });
});
