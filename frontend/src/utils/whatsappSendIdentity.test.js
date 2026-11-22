import { getSendIdentity, finishSendIdentity } from './whatsappSendIdentity';
import { TextEncoder } from 'util';
import { createRemoteOperationsApi } from '../services/operationsApi';
global.TextEncoder = TextEncoder;

beforeEach(() => { sessionStorage.clear(); Object.defineProperty(global, 'crypto', { configurable: true, value: require('crypto').webcrypto }); });
test('reuses interrupted draft identity after reload without storing text or credentials', async () => {
  const args = { actorId: 7, orderId: 18, mode: 'text', content: 'private customer text' };
  const first = await getSendIdentity(args);
  expect(await getSendIdentity(args)).toEqual(first);
  expect(sessionStorage.getItem(sessionStorage.key(0))).not.toContain(args.content);
  expect(first.fingerprint).toMatch(/^[a-f0-9]{64}$/);
  finishSendIdentity(args, first);
  expect((await getSendIdentity(args)).key).not.toEqual(first.key);
});
test('separates actor, order, mode and changed content', async () => {
  const args = { actorId: 7, orderId: 18, mode: 'text', content: 'hello' };
  const first = await getSendIdentity(args);
  for (const change of [{actorId:8},{orderId:19},{mode:'reminder'},{content:'changed'}]) {
    expect((await getSendIdentity({...args,...change})).key).not.toEqual(first.key);
  }
});
test('both send APIs preserve supplied UUID in Idempotency-Key', async () => {
  const post = jest.fn(); const api = createRemoteOperationsApi({post});
  const key = '32144ca5-9f19-4555-815e-2b8c3794a5aa';
  api.sendOrderWhatsAppChat(18, {message:'hello',idempotencyKey:key});
  api.sendWhatsAppByReference({reference:'SO18',idempotencyKey:key});
  expect(post.mock.calls.map(call => call[2]?.headers?.['Idempotency-Key'])).toEqual([key,key]);
});
