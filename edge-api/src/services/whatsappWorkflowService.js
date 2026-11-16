import { readWhatsAppSettingsFromEnv } from './whatsappService.js';
const uuid = value => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value || ''));
const positiveId = value => Number.isSafeInteger(Number(value)) && Number(value) > 0;
export function createWhatsAppWorkflowService({ getDatabase, requireRoles, readOrder, canAccess, json, readJson }) {
  const errorResponse = (error, request, env) => json({ message: error.message || 'WhatsApp workflow failed' },
    error.code === '42501' ? 403 : error.code === 'PT409' ? 409 : error.code === 'P0002' ? 404 : error.code === '22023' ? 400 : 500, request, env);
  return {
    async attempts(request, orderId, env) {
      const actor = await requireRoles(request, env, ['admin', 'operations_manager', 'technician']);
      if (!actor) return json({ message: 'Authentication required' }, 401, request, env);
      const order = await readOrder(env, Number(orderId));
      if (!order) return json({ message: 'Order not found' }, 404, request, env);
      if (!await canAccess(env, actor, order)) return json({ message: 'Order access required' }, 403, request, env);
      const phone = readWhatsAppSettingsFromEnv(env).phoneNumberId;
      if (!phone) return json({ attempts: [] }, 200, request, env);
      try {
        const rows = await getDatabase(env).whatsapp.attempts(Number(orderId), phone, Number(actor.sub || actor.id), actor.role);
        return json({ attempts: rows.map(r => ({ ...r, state: r.state === 'sending' && Date.now() - Date.parse(r.createdAt) > 120000 ? 'unknown' : r.state })) }, 200, request, env);
      } catch (error) { return errorResponse(error, request, env); }
    },
    async triage(request, env, linked = false) {
      const actor = await requireRoles(request, env, ['admin', 'operations_manager']);
      if (!actor) return json({ message: 'Triage access required' }, 403, request, env);
      const phone = readWhatsAppSettingsFromEnv(env).phoneNumberId;
      if (!phone) return json({ messages: [], nextCursor: null, configured: false }, 200, request, env);
      const url = new URL(request.url), cursor = url.searchParams.get('cursor');
      if (cursor && !positiveId(cursor)) return json({ message: 'Invalid cursor' }, 400, request, env);
      const limit = Math.max(1, Math.min(Number(url.searchParams.get('limit')) || 25, 100));
      try { return json(await getDatabase(env).whatsapp.triage(phone, { linked, cursor, limit }), 200, request, env); }
      catch (error) { return errorResponse(error, request, env); }
    },
    async link(request, messageId, env, unlink = false) {
      const actor = await requireRoles(request, env, ['admin', 'operations_manager']);
      if (!actor) return json({ message: 'Triage access required' }, 403, request, env);
      const phone = readWhatsAppSettingsFromEnv(env).phoneNumberId;
      if (!phone) return json({ message: 'Business phone not configured' }, 503, request, env);
      const body = await readJson(request);
      if (!positiveId(messageId) || (!unlink && !positiveId(body.orderId)) || !uuid(body.idempotencyKey)
          || !Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0
          || !String(body.reason || '').trim() || String(body.reason).length > 1000) {
        return json({ message: 'Order, reason, expectedVersion and UUID identity required' }, 400, request, env);
      }
      try { return json(await getDatabase(env).whatsapp.link(actor, phone, Number(messageId), {
        ...body, orderId: unlink ? null : Number(body.orderId), reason: String(body.reason).trim(),
      }), 200, request, env); } catch (error) { return errorResponse(error, request, env); }
    },
  };
}
