import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import OrderInternalChatPanel from './OrderInternalChatPanel';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: {
    chats: {
      getInternal: jest.fn().mockResolvedValue({ messages: [] }),
      sendInternal: jest.fn().mockResolvedValue({ messages: [] }),
    },
  },
}));

describe('OrderInternalChatPanel', () => {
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

  it('embeds internal notes inside an existing order card without creating another card', async () => {
    await act(async () => {
      root.render(<OrderInternalChatPanel embedded lang="en" order={{ id: 'order-1' }} />);
    });

    const heading = Array.from(container.querySelectorAll('h1, h2, h3, h4, h5, h6'))
      .find((element) => element.textContent.includes('Internal order notes'));
    const panel = heading.closest('.ops-order-chat-panel');
    expect(panel).not.toBeNull();
    expect(panel.classList.contains('is-embedded')).toBe(true);
    expect(panel.classList.contains('detail-card')).toBe(false);
  });
});
