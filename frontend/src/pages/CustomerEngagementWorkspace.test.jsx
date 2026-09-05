import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerEngagementWorkspace from './CustomerEngagementWorkspace';

const mockGetSummary = jest.fn();
const mockListFollowUps = jest.fn();
jest.mock('../repositories/customerEngagementRepository', () => ({
  __esModule: true,
  default: {
    getSummary: (...args) => mockGetSummary(...args),
    listFollowUps: (...args) => mockListFollowUps(...args),
  },
}));
jest.mock('../context/AuthContext', () => ({ useAuth: () => ({ user: { role: 'customer_service' } }) }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));
jest.mock('react-router-dom', () => ({
  Link: ({ children, to, ...props }) => <a href={to} {...props}>{children}</a>,
  useLocation: () => ({ pathname: '/customer-service', search: '' }),
}));

describe('CustomerEngagementWorkspace', () => {
  let node;
  let root;
  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    mockGetSummary.mockReset();
    mockListFollowUps.mockReset();
    node = document.createElement('div');
    document.body.appendChild(node);
    root = createRoot(node);
  });
  afterEach(() => {
    act(() => root.unmount());
    node.remove();
    global.IS_REACT_ACT_ENVIRONMENT = false;
  });

  it('renders server summary and a masked follow-up card', async () => {
    mockGetSummary.mockResolvedValue({
      operationalDate: '2026-09-06',
      mine: { overdue: 1, today: 2, tomorrow: 3, upcoming: 4, urgent: 1, total: 10 },
      workspace: { overdue: 2, today: 4, tomorrow: 6, upcoming: 8, urgent: 3, total: 20 },
    });
    mockListFollowUps.mockResolvedValue({ results: [{
      id: 41, version: 2, dueAt: '2026-09-06T12:00:00.000Z', reason: 'Confirm visit', priority: 'urgent',
      assigneeName: 'Agent', subjectReference: 'SO-90', subjectName: 'Customer', contactPhoneLast4: '6789',
    }] });

    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    expect(node.querySelector('[data-testid="customer-engagement-workspace"]')).not.toBeNull();
    expect(node.textContent).toContain('Today follow-up');
    expect(node.textContent).toContain('SO-90');
    expect(node.textContent).toContain('•••• 6789');
    expect(node.textContent).not.toContain('050');
    expect(mockListFollowUps).toHaveBeenCalledWith({ scope: 'mine', due: 'today', limit: 50 });
  });

  it('shows a real empty state without fabricated cards', async () => {
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-09-06', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValue({ results: [] });
    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    expect(node.textContent).toContain('No follow-ups in this scope.');
    expect(node.querySelectorAll('.ces-followup-card')).toHaveLength(0);
  });
});
