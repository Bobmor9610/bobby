import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import OrderInternalChatPanel from './OrderInternalChatPanel';

jest.mock('../repositories/coreRepository', () => ({ __esModule: true, default: { chats: { getInternal: jest.fn(), sendInternal: jest.fn() } } }));
jest.mock('react-hot-toast', () => ({ success: jest.fn(), error: jest.fn() }));
global.IS_REACT_ACT_ENVIRONMENT = true;

test('labels the history window, renders HTML as text, and sends the entered note', async () => {
  const attack = '<img src=x onerror="window.__chatAttack=1">';
  const messages = Array.from({ length: 200 }, (_, i) => ({ id: i + 1, body: i === 199 ? attack : `Note ${i}`, actorName: 'Synthetic' }));
  coreRepository.chats.getInternal.mockResolvedValue({ messages });
  coreRepository.chats.sendInternal.mockResolvedValue({ messages: [{ id: 201, body: 'New note' }] });
  const host = document.createElement('div');
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<OrderInternalChatPanel order={{ id: 'ORD-12' }} lang="ar" />));
    expect(host.textContent).toContain('تُعرض أحدث 200 ملاحظة مرتبة زمنيًا.');
    expect(host.textContent).toContain(attack);
    expect(host.querySelector('img')).toBeNull();
    const input = host.querySelector('textarea');
    act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(input, 'New note');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const send = [...host.querySelectorAll('button')].find(button => button.textContent.includes('حفظ الملاحظة'));
    await act(async () => send.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(coreRepository.chats.sendInternal).toHaveBeenCalledWith('ORD-12', 'New note');
    expect(host.textContent).toContain('New note');
  } finally {
    act(() => root.unmount());
    host.remove();
  }
});
