import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import TechnicianOrderActions from './TechnicianOrderActions';

const labels = {
  assignedTechnician: 'Assigned technician',
  delegateSelf: 'Keep with me',
  shareOrder: 'Share order',
  exportOrder: 'Export order',
  openMap: 'Map',
  whatsapp: 'WhatsApp',
  call: 'Call',
  quickActions: 'Quick actions',
};

const order = {
  id: 'order-1',
  soId: 'SO-101',
  status: 'scheduled',
  technicianId: 'lead-1',
};

describe('TechnicianOrderActions', () => {
  let container;
  let root;

  beforeEach(() => {
    global.IS_REACT_ACT_ENVIRONMENT = true;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    delete global.IS_REACT_ACT_ENVIRONMENT;
  });

  const renderActions = (props = {}) => {
    act(() => {
      root.render(
        <TechnicianOrderActions
          labels={labels}
          lang="en"
          order={order}
          {...props}
        />
      );
    });
  };

  const clickButton = (label) => {
    const button = Array.from(container.querySelectorAll('button'))
      .find((item) => item.textContent.trim() === label);
    act(() => button.click());
  };

  it('groups sharing and contact actions while preserving their callbacks', () => {
    const handlers = {
      onCall: jest.fn(),
      onOpenMap: jest.fn(),
      onOpenWhatsApp: jest.fn(),
      onShare: jest.fn(),
      onExport: jest.fn(),
    };
    renderActions(handlers);

    clickButton('Share order');
    clickButton('Export order');
    clickButton('Map');
    clickButton('WhatsApp');
    clickButton('Call');

    expect(handlers.onShare).toHaveBeenCalledWith(order);
    expect(handlers.onExport).toHaveBeenCalledWith(order);
    expect(handlers.onOpenMap).toHaveBeenCalledWith(order);
    expect(handlers.onOpenWhatsApp).toHaveBeenCalledWith(order);
    expect(handlers.onCall).toHaveBeenCalledWith(order);
    expect(container.querySelector('[role="group"]').getAttribute('aria-label')).toBe('Quick actions');
  });

  it('allows a regional manager to delegate active work but not completed work', () => {
    const onDelegate = jest.fn();
    const commonProps = {
      isRegionalLead: true,
      onDelegate,
      teamTechnicians: [{ id: 'tech-2', name: 'Field technician' }],
      technician: { id: 'lead-1' },
    };
    renderActions(commonProps);

    const select = container.querySelector('select');
    act(() => {
      select.value = 'tech-2';
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(onDelegate).toHaveBeenCalledWith(order, 'tech-2');

    renderActions({ ...commonProps, order: { ...order, status: 'completed' } });
    expect(container.querySelector('select')).toBeNull();
  });
});
