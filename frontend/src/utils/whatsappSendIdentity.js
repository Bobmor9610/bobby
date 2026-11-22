// Only opaque request identity is persisted. Never persist message bodies or tokens.
const storageKey = ({ actorId, orderId, mode }) => `whatsapp-intent:${actorId}:${orderId}:${mode}`;
export async function getSendIdentity(args) {
  if (!args.actorId || !args.orderId) throw new Error('Authenticated order identity required');
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify([String(args.orderId), args.mode, args.content])));
  const fingerprint = Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
  const name = `${storageKey(args)}:${fingerprint}`;
  let previous;
  try { previous = JSON.parse(sessionStorage.getItem(name)); } catch { /* Invalid stored identity is replaced. */ }
  if (previous?.fingerprint === fingerprint && previous?.key) return previous;
  const identity = { key: crypto.randomUUID(), fingerprint };
  sessionStorage.setItem(name, JSON.stringify(identity));
  return identity;
}
export function finishSendIdentity(args, identity) {
  const name = `${storageKey(args)}:${identity.fingerprint}`;
  const previous = JSON.parse(sessionStorage.getItem(name) || 'null');
  if (previous?.key === identity.key) sessionStorage.removeItem(name);
}
export const isUncertainWhatsAppAttempt = (attempt) => ['sending', 'unknown'].includes(attempt?.state);
