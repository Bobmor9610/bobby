// Internal order conversation: sending one message.
//
// The technician app keeps unsent messages in an outbox and resends them after a lost answer,
// a killed process or a reconnect. Each message carries a UUID in the Idempotency-Key header;
// append_order_message (20261129190000_order_message_idempotency.sql) returns the first stored
// row for the same actor and key, so a resend answers 200 instead of creating a duplicate, and
// notifies nobody again. A new message returns the push intents it committed; they are dispatched here.
// The key is optional: the operations web panel sends none and keeps its previous behaviour.

export const ORDER_MESSAGE_MAX_LENGTH = 2000;
export const ORDER_MESSAGE_ROLES = Object.freeze(["admin", "operations_manager", "customer_service", "technician"]);
const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

const failure = (json, request, env, status, code, message = code) => json({ code, message }, status, request, env);

export function createOrderMessageSender({
  requireRoles,
  readServiceOrderById,
  canActorAccessOrderConversation,
  resolveOrderNumericId,
  readJson,
  insertOrderMessageRow,
  readOrderMessageRows,
  mapOrderMessageRow,
  json,
  dispatchPushOutbox = null,
  log = console,
}) {
  return async function sendOrderMessage(request, orderId, env) {
    const actor = await requireRoles(request, env, [...ORDER_MESSAGE_ROLES]);
    if (!actor) return json({ message: "Authentication required" }, 401, request, env);

    const rawKey = request.headers.get("idempotency-key");
    const clientMessageId = rawKey === null ? null : String(rawKey).trim().toLowerCase();
    if (clientMessageId !== null && !KEY_PATTERN.test(clientMessageId)) {
      return failure(json, request, env, 400, "ORDER_MESSAGE_IDEMPOTENCY_INVALID");
    }

    const order = await readServiceOrderById(env, Number(orderId));
    if (!order) return json({ code: "ORDER_NOT_FOUND", message: "Order not found" }, 404, request, env);
    if (!(await canActorAccessOrderConversation(env, actor, order))) {
      return json({ code: "ORDER_ACCESS_REQUIRED", message: "Order access required" }, 403, request, env);
    }
    const numericOrderId = resolveOrderNumericId(order, orderId);
    if (!numericOrderId) return json({ message: "Valid order id is required." }, 400, request, env);

    const body = await readJson(request);
    const raw = body?.message ?? body?.body ?? "";
    const message = typeof raw === "string" ? raw.trim() : "";
    if (!message) return failure(json, request, env, 400, "ORDER_MESSAGE_REQUIRED", "Message is required.");
    // A keyed message is refused rather than cut, so a resend can never differ from what was stored.
    if (clientMessageId && message.length > ORDER_MESSAGE_MAX_LENGTH) {
      return failure(json, request, env, 400, "ORDER_MESSAGE_TOO_LONG");
    }

    let stored;
    try {
      stored = await insertOrderMessageRow(env, numericOrderId, actor, message.slice(0, ORDER_MESSAGE_MAX_LENGTH), clientMessageId);
    } catch (error) {
      const text = String(error?.message || error);
      if (/\bORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED\b/.test(text)) {
        return failure(json, request, env, 409, "ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED");
      }
      // The database refuses an inactive actor or a technician outside the order's team.
      if (error?.code === "42501") {
        return json({ code: "ORDER_ACCESS_REQUIRED", message: "Order access required" }, 403, request, env);
      }
      // Never return database text. The app keeps the message and resends it with the same key.
      log.error("Order message append failed", {
        requestId: String(request.headers.get("x-request-id") || "").slice(0, 200),
        error: text.slice(0, 300),
      });
      return failure(json, request, env, 503, "ORDER_MESSAGES_UNAVAILABLE", "Unable to save order message.");
    }

    const replayed = stored?.replayed === true;
    const outboxIds = Array.isArray(stored?.deliveryOutboxIds) ? stored.deliveryOutboxIds : [];
    if (!replayed && outboxIds.length && dispatchPushOutbox) {
      // The message and its inbox/outbox intents already committed together. A queue outage must
      // not turn a saved message into an error the app would retry; the outbox replay sends it.
      try {
        await dispatchPushOutbox(env, { outboxIds });
      } catch {
        log.warn("internal_message_push_dispatch_pending", { messageId: stored?.id ?? null });
      }
    }
    // The message is stored; a failed re-read must not turn that into an error the app would retry.
    const rows = await readOrderMessageRows(env, numericOrderId).catch(() => []);
    return json({
      available: true,
      messages: rows.map(mapOrderMessageRow),
      sent: stored ? mapOrderMessageRow(stored) : null,
      replayed,
      orderId: numericOrderId,
    }, replayed ? 200 : 201, request, env);
  };
}
