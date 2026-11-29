import { AUDIT_ACTIONS, AUDIT_EVENT_TYPES } from "./auditService.js";

export function mapActionItem(row = {}) {
  return {
    id: row.id,
    managerKey: row.manager_technician_id ? String(row.manager_technician_id) : "unowned",
    explanation: row.explanation || "",
    correctiveAction: row.corrective_action || "",
    responsiblePerson: row.responsible_person || "",
    followUpDate: row.follow_up_date || null,
    status: row.status,
    operationalDate: row.operational_date,
    closedAt: row.closed_at || null,
    closingNote: row.closing_note || "",
  };
}

export function createEndOfDayActionItemsService({ requireRoles, readJson, json, getDatabase, writeAuditLog }) {
  return {
    async close(request, id, env) {
      const actor = await requireRoles(request, env, ["admin", "operations_manager"]);
      if (!actor) return json({ code: "ACTION_ITEM_ACCESS_DENIED", message: "Admin or operations manager access required" }, 403, request, env);
      const itemId = Number(id);
      const body = await readJson(request).catch(() => ({}));
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || body?.status !== "done") {
        return json({ code: "ACTION_ITEM_INVALID", message: "A valid item id and status done are required" }, 400, request, env);
      }
      const note = String(body.note || "").trim().slice(0, 1000);
      const row = await getDatabase(env).operations.closeEndOfDayActionItem({ id: itemId, note, userId: Number(actor.sub) });
      if (!row) return json({ code: "ACTION_ITEM_NOT_OPEN", message: "This action is not open" }, 409, request, env);
      await writeAuditLog(env, request, {
        eventType: AUDIT_EVENT_TYPES.END_OF_DAY_ACTION_ITEM,
        actor: { id: Number(actor.sub), name: actor.name, email: actor.email, role: actor.role },
        action: AUDIT_ACTIONS.END_OF_DAY_ACTION_ITEM_CLOSED,
        targetType: "end_of_day_action_item",
        targetId: String(itemId),
        targetLabel: `End-of-day action ${itemId}`,
        metadata: { note },
      });
      return json({ item: mapActionItem(row) }, 200, request, env);
    },
  };
}
