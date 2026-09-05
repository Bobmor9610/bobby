import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import CustomerEngagementTimeline from './CustomerEngagementTimeline';

const mockListTimeline = jest.fn();
jest.mock('../repositories/customerEngagementRepository', () => ({ __esModule: true, default: { listTimeline: (...args) => mockListTimeline(...args) } }));
jest.mock('../context/LangContext', () => ({ useLang: () => ({ lang: 'en' }) }));

test('renders only explicitly persisted communication outcomes', async () => {
  global.IS_REACT_ACT_ENVIRONMENT = true;
  mockListTimeline.mockResolvedValue({ results: [{
    id: 9, occurredAt: '2026-09-06T09:00:00.000Z', channel: 'call', outcome: 'confirmed',
    contactPersonName: 'Mona', contactPhoneLast4: '4567', publicNote: 'Visit confirmed', actorUserId: 8,
    actorName: 'Agent', subject: { kind: 'order', id: 42 }, subjectReference: 'SO-42', subjectName: 'Customer',
  }], hasMore: false });
  const node = document.createElement('div');
  const root = createRoot(node);
  await act(async () => { root.render(<CustomerEngagementTimeline />); });
  expect(node.textContent).toContain('SO-42');
  expect(node.textContent).toContain('Visit confirmed');
  expect(node.textContent).toContain('Agent');
  expect(mockListTimeline).toHaveBeenCalledWith({ limit: 40 });
  act(() => root.unmount());
  global.IS_REACT_ACT_ENVIRONMENT = false;
});
