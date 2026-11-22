import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerEngagementWorkspace from './CustomerEngagementWorkspace';

const mockGetSummary = jest.fn();
const mockListFollowUps = jest.fn();
const mockGetSubjectContact = jest.fn();
const mockRecordInteraction = jest.fn();
const mockMaterializeFollowUps = jest.fn();
jest.mock('../repositories/customerEngagementRepository', () => ({
  __esModule: true,
  default: {
    getSummary: (...args) => mockGetSummary(...args),
    listFollowUps: (...args) => mockListFollowUps(...args),
    getSubjectContact: (...args) => mockGetSubjectContact(...args),
    recordInteraction: (...args) => mockRecordInteraction(...args),
    materializeFollowUps: (...args) => mockMaterializeFollowUps(...args),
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
    mockGetSubjectContact.mockReset();
    mockRecordInteraction.mockReset();
    mockMaterializeFollowUps.mockReset();
    mockMaterializeFollowUps.mockResolvedValue({ outcome: 'materialized', createdCount: 0 });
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
      automationRule: 'zamil_schedule_confirmation', assigneeName: 'Agent', subjectReference: 'SO-90', subjectName: 'Customer', contactPhoneLast4: '6789',
    }] });

    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    expect(node.querySelector('[data-testid="customer-engagement-workspace"]')).not.toBeNull();
    expect(node.textContent).toContain('Today follow-up');
    expect(node.querySelector('.ces-kpi-panel').textContent).toContain('Follow-up KPI dashboard');
    expect(node.querySelector('.ces-kpi-panel progress').value).toBe(10);
    expect(node.textContent).toContain('SO-90');
    expect(node.textContent).toContain('•••• 6789');
    expect(node.textContent).toContain('Automatic');
    expect(node.textContent).not.toContain('050');
    expect(mockListFollowUps).toHaveBeenCalledWith({ scope: 'mine', due: 'today', subjectType: 'all', search: '', limit: 50 });
  });

  it('shows a real empty state without fabricated cards', async () => {
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-09-06', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValue({ results: [] });
    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    expect(node.textContent).toContain('No follow-ups in this scope.');
    expect(node.querySelectorAll('.ces-followup-card')).toHaveLength(0);
  });

  it('opens a dedicated Zamil queue with a server-side source filter', async () => {
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-09-06', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValue({ results: [] });
    await act(async () => { root.render(<CustomerEngagementWorkspace view="zamil" />); });
    expect(node.textContent).toContain('Zamil customer follow-up');
    expect(node.querySelector('input[type="search"]')).not.toBeNull();
    expect(node.querySelector('.ces-metrics')).toBeNull();
    expect(mockListFollowUps).toHaveBeenCalledWith({
      scope: 'mine', due: 'today', subjectType: 'zamil', search: '', limit: 50,
    });
  });

  it('opens school coordination as an isolated project-school queue', async () => {
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-09-06', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValue({ results: [] });
    await act(async () => { root.render(<CustomerEngagementWorkspace view="school" />); });
    expect(node.textContent).toContain('School coordination');
    expect(mockListFollowUps).toHaveBeenCalledWith({
      scope: 'mine', due: 'today', subjectType: 'school', search: '', limit: 50,
    });
  });

  it('runs queue search only after the explicit search action', async () => {
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-09-06', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValue({ results: [] });
    await act(async () => { root.render(<CustomerEngagementWorkspace view="zamil" />); });
    const input = node.querySelector('input[type="search"]');
    const valueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
    await act(async () => {
      valueSetter.call(input, ' 65910042 ');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(mockListFollowUps).toHaveBeenCalledTimes(1);
    await act(async () => {
      node.querySelector('form[role="search"]').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(mockListFollowUps).toHaveBeenLastCalledWith({
      scope: 'mine', due: 'today', subjectType: 'zamil', search: '65910042', limit: 50,
    });
  });

  it('refreshes real source signals before reloading the queue', async () => {
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-09-06', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValue({ results: [] });
    mockMaterializeFollowUps.mockResolvedValue({ outcome: 'materialized', createdCount: 2 });
    await act(async () => { root.render(<CustomerEngagementWorkspace />); });

    await act(async () => {
      node.querySelector('.ces-hero-status button').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });

    expect(mockMaterializeFollowUps).toHaveBeenCalledTimes(1);
    expect(mockListFollowUps).toHaveBeenCalledTimes(2);
    expect(node.textContent).toContain('2 new follow-ups were created');
  });

  it('reveals contact on demand and atomically records the outcome against the current follow-up', async () => {
    const followUp = {
      id: 41, version: 2, dueAt: '2026-09-06T12:00:00.000Z', reason: 'Confirm visit', priority: 'urgent',
      assigneeName: 'Agent', subjectReference: '65910042', subjectName: 'Customer', contactPhoneLast4: '4567',
      subject: { kind: 'order', id: 42 },
    };
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-09-06', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValue({ results: [followUp] });
    mockGetSubjectContact.mockResolvedValue({
      subject: followUp.subject, subjectReference: '65910042', subjectName: 'Customer', contactName: 'Customer',
      contactPhone: '0500004567', contactPhoneE164: '966500004567', whatsappPhoneE164: '966500004567', contactPhoneLast4: '4567',
    });
    mockRecordInteraction.mockResolvedValue({ outcome: 'created', interaction_id: 90, completed_follow_up_id: 41, next_follow_up_id: null });

    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    expect(node.textContent).not.toContain('0500004567');
    await act(async () => {
      node.querySelector('.ces-contact-button').dispatchEvent(new MouseEvent('click', { bubbles: true }));
      await Promise.resolve();
    });
    expect(node.querySelector('[role="dialog"]')).not.toBeNull();
    expect(node.textContent).toContain('0500004567');
    expect(node.querySelector('a[href="tel:0500004567"]')).not.toBeNull();
    expect(node.querySelector('a[href="https://wa.me/966500004567"]')).not.toBeNull();

    await act(async () => {
      node.querySelector('.ces-dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
      await Promise.resolve();
    });
    expect(mockRecordInteraction).toHaveBeenCalledTimes(1);
    const [kind, id, payload] = mockRecordInteraction.mock.calls[0];
    expect({ kind, id }).toEqual({ kind: 'order', id: 42 });
    expect(payload).toEqual(expect.objectContaining({
      channel: 'call', outcome: 'answered', completeFollowUpId: 41, completeFollowUpVersion: 2, nextFollowUp: null,
    }));
    expect(payload.idempotencyKey.length).toBeGreaterThanOrEqual(16);
    expect(node.textContent).toContain('The contact outcome was saved');
  });

  it('retries the identical interaction command after a lost response, including its timestamp', async () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-11-16T09:00:00Z'));
    try {
      const followUp = { id: 41, version: 2, dueAt: '2026-11-16T09:00:00Z', reason: 'Retry proof', priority: 'normal', assigneeName: 'Agent', subjectReference: 'SO-RETRY', subjectName: 'Customer', contactPhoneLast4: '4567', subject: { kind: 'order', id: 42 } };
      mockGetSummary.mockResolvedValue({ operationalDate: '2026-11-16', mine: {}, workspace: {} });
      mockListFollowUps.mockResolvedValue({ results: [followUp] });
      mockGetSubjectContact.mockResolvedValue({ contactPhone: '0500004567' });
      mockRecordInteraction.mockRejectedValueOnce(new Error('Network response lost')).mockResolvedValueOnce({ outcome: 'replayed' });
      await act(async () => { root.render(<CustomerEngagementWorkspace />); });
      await act(async () => { node.querySelector('.ces-contact-button').click(); });
      await act(async () => { node.querySelector('.ces-dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      const firstPayload = mockRecordInteraction.mock.calls[0][2];
      jest.setSystemTime(new Date('2026-11-16T09:02:00Z'));
      await act(async () => { node.querySelector('.ces-dialog form').dispatchEvent(new Event('submit', { bubbles: true, cancelable: true })); });
      expect(mockRecordInteraction).toHaveBeenCalledTimes(2);
      expect(mockRecordInteraction.mock.calls[1][2]).toEqual(firstPayload);
    } finally { jest.useRealTimers(); }
  });

  it('loads the next follow-up page without dropping or duplicating existing tasks', async () => {
    const row = id => ({ id, version: 0, dueAt: '2026-11-16T09:00:00Z', reason: 'Task '+id, priority: 'normal', subjectReference: 'SO-'+id, subjectName: 'Customer '+id, subject: { kind: 'order', id } });
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-11-16', mine: {}, workspace: {} });
    mockListFollowUps.mockResolvedValueOnce({ results: [row(1)], hasMore: true, nextCursor: 'opaque-next' }).mockResolvedValueOnce({ results: [row(1),row(2)], hasMore: false });
    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    const more = [...node.querySelectorAll('button')].find(b => b.textContent === 'Load more');
    expect(more).toBeDefined();
    await act(async () => { more.click(); });
    expect(mockListFollowUps).toHaveBeenLastCalledWith({ scope: 'mine', due: 'today', subjectType: 'all', search: '', limit: 50, cursor: 'opaque-next' });
    expect(node.querySelectorAll('.ces-followup-card')).toHaveLength(2);
    expect([...node.querySelectorAll('button')].some(b => b.textContent === 'Load more')).toBe(false);
  });

  it('ignores the old scope response when it finishes after the selected workspace response', async () => {
    let resolveOld;
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-11-16', mine: {}, workspace: {} });
    mockListFollowUps.mockReturnValueOnce(new Promise(resolve => { resolveOld=resolve; })).mockResolvedValueOnce({ results: [{ id: 2, version: 0, dueAt: '2026-11-16T09:00:00Z', reason: 'Workspace current', priority: 'normal', subjectReference: 'WORKSPACE-CURRENT', subjectName: 'Current' }] });
    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    await act(async () => { [...node.querySelectorAll('button')].find(b => b.textContent.trim() === 'Team workspace').click(); });
    expect(node.textContent).toContain('WORKSPACE-CURRENT');
    await act(async () => { resolveOld({ results: [{ id: 1, version: 0, dueAt: '2026-11-16T09:00:00Z', reason: 'Old mine', priority: 'normal', subjectReference: 'OLD-MINE', subjectName: 'Old' }] }); });
    expect(node.textContent).toContain('WORKSPACE-CURRENT');
    expect(node.textContent).not.toContain('OLD-MINE');
  });


  it('does not reload a previous scope when an earlier source refresh finishes late', async () => {
    let resolveMaterialize;
    mockGetSummary.mockResolvedValue({ operationalDate: '2026-11-16', mine: {}, workspace: {} });
    const row = name => ({ id: name==='OLD-MINE'?1:2, version: 0, dueAt: '2026-11-16T09:00:00Z', reason: 'Contact', priority: 'normal', subjectReference: name, subjectName: name });
    mockListFollowUps.mockResolvedValueOnce({ results: [row('OLD-MINE')] }).mockResolvedValueOnce({ results: [row('WORKSPACE-CURRENT')] }).mockResolvedValue({ results: [row('OLD-MINE')] });
    mockMaterializeFollowUps.mockReturnValue(new Promise(resolve => { resolveMaterialize = resolve; }));
    await act(async () => { root.render(<CustomerEngagementWorkspace />); });
    await act(async () => { node.querySelector('.ces-hero-status button').click(); });
    await act(async () => { [...node.querySelectorAll('button')].find(b => b.textContent.trim() === 'Team workspace').click(); });
    await act(async () => { resolveMaterialize({ createdCount: 1 }); });
    expect(node.textContent).toContain('WORKSPACE-CURRENT');
    expect(mockListFollowUps).toHaveBeenCalledTimes(2);
  });

});
