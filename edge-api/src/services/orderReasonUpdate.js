import { AUDIT_ACTIONS, AUDIT_EVENT_TYPES } from "./auditService.js";
import { UNREACHABLE_REASON_TOKEN } from "./dailyOrderFacts.js";
import { validateOrderReasonFields } from "./orderControlPolicy.js";

// A reason-only update (end-of-day "add reason") records why an open order is still open. It
// writes only the reason columns and the order audit log, so an order with missing schedule,
// map link or other legacy gaps can still receive its reason. Operations managers and admins
// only; other roles keep the full update route behaviour.
const REASON_KEYS = new Set(["delayReason", "delayNote", "customerAction", "rescheduleReason"]);

export function isReasonOnlyUpdate(body = {}) {
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const keys = Object.keys(body).filter((key) => body[key] !== undefined);
  if (!keys.length || keys.some((key) => !REASON_KEYS.has(key))) return false;
  if (body.customerAction !== undefined && body.customerAction !== "defer_requested") return false;
  return true;
}

const clean = (value) => String(value ?? "").trim();

export function describeReasonChange(existing = {}, next = {}) {
  const parts = [];
  if (next.delayReason !== clean(existing.delay_reason)) {
    parts.push(next.delayReason === UNREACHABLE_REASON_TOKEN ? "العميل تعذّر الوصول إليه" : `السبب: ${next.delayReason || "(مسح السبب)"}`);
  }
  if (next.customerAction === "defer_requested" && clean(existing.customer_action) !== "defer_requested") parts.push("العميل طلب التأجيل");
  if (next.rescheduleReason !== clean(existing.reschedule_reason)) parts.push(`سبب التغيير: ${next.rescheduleReason || "(مسح السبب)"}`);
  if (next.delayNote !== clean(existing.delay_note)) parts.push(`الملاحظة: ${next.delayNote || "(مسح الملاحظة)"}`);
  return parts;
}

export async function recordOrderReasonOnly({ env, request, actor, orderId, body, json, writeAuditLog, normalizeAuditLogEntries, parseJsonArray, readOrder }) {
  const invalid = validateOrderReasonFields(body);
  if (invalid) return json(invalid, 422, request, env);
  const existing = await env.DB.prepare(
    `SELECT id, status, request_number, delay_reason, delay_note, customer_action, reschedule_reason, audit_log_json
     FROM service_orders
     WHERE id = ?`
  ).bind(orderId).first();
  if (!existing) return json({ message: "Order not found" }, 404, request, env);

  const next = {
    delayReason: body.delayReason !== undefined ? clean(body.delayReason) : clean(existing.delay_reason),
    delayNote: body.delayNote !== undefined ? clean(body.delayNote) : clean(existing.delay_note),
    customerAction: body.customerAction !== undefined ? body.customerAction : clean(existing.customer_action) || "none",
    rescheduleReason: body.rescheduleReason !== undefined ? clean(body.rescheduleReason) : clean(existing.reschedule_reason),
  };
  const changes = describeReasonChange(existing, next);
  const nextAuditLog = normalizeAuditLogEntries([
    ...normalizeAuditLogEntries(parseJsonArray(existing.audit_log_json)),
    {
      type: "coordination",
      actor: actor.role === "admin" ? "admin" : "operations_manager",
      message: changes.length ? `سجل مدير العمليات سبباً للطلب. ${changes.join(" · ")}` : "أعاد مدير العمليات حفظ سبب الطلب دون تغيير.",
      createdAt: new Date().toISOString(),
    },
  ]);

  await env.DB.prepare(
    `UPDATE service_orders
     SET delay_reason = ?, delay_note = ?, customer_action = ?, reschedule_reason = ?, audit_log_json = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`
  ).bind(next.delayReason, next.delayNote, next.customerAction, next.rescheduleReason, JSON.stringify(nextAuditLog), orderId).run();

  await writeAuditLog(env, request, {
    eventType: AUDIT_EVENT_TYPES.ORDER_UPDATE,
    actor,
    action: AUDIT_ACTIONS.UPDATED_ORDER,
    targetType: "service_order",
    targetId: String(orderId),
    targetLabel: clean(existing.request_number) || String(orderId),
    before: {
      delayReason: clean(existing.delay_reason), delayNote: clean(existing.delay_note),
      customerAction: clean(existing.customer_action) || "none", rescheduleReason: clean(existing.reschedule_reason),
    },
    after: next,
    metadata: { fields: Object.keys(body).filter((key) => body[key] !== undefined), source: "reason_only_update" },
  });

  return json({ order: await readOrder(env, orderId) }, 200, request, env);
}

// Entry point used by the order update route. Returns null when the request is not a
// reason-only update by an operations manager or admin, so every other role and every mixed
// body continues through the full update route unchanged.
export async function tryRecordOrderReason({ isOperationsManager = false, body, ...context }) {
  if (!isOperationsManager || !isReasonOnlyUpdate(body)) return null;
  return recordOrderReasonOnly({ body, ...context });
}
