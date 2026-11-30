import { AUDIT_ACTIONS, AUDIT_EVENT_TYPES } from "./auditService.js";

export function mapActionItem(row = {}) {
  return {
    id: row.id,
    managerKey: row.manager_technician_id ? String(row.manager_technician_id) : "unowned",
    managerName: String(row.manager?.name || "").trim(),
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
      const body = await readJson(request);
      if (!Number.isSafeInteger(itemId) || itemId <= 0 || body?.status !== "done") {
        return json({ code: "ACTION_ITEM_INVALID", message: "A valid item id and status done are required" }, 400, request, env);
      }
      const note = String(body.note || "").trim().slice(0, 1000);
      const operations = getDatabase(env).operations;
      const row = await operations.closeEndOfDayActionItem({ id: itemId, note, userId: Number(actor.sub) });
      if (!row) {
        // The conditional update matched nothing: tell a missing item from one that is no longer open,
        // and return the current state so the second closer sees who already closed it (design 7).
        const current = typeof operations.getEndOfDayActionItem === "function"
          ? await operations.getEndOfDayActionItem({ id: itemId })
          : null;
        if (!current && typeof operations.getEndOfDayActionItem === "function") {
          return json({ code: "ACTION_ITEM_NOT_FOUND", message: "Action item not found" }, 404, request, env);
        }
        return json({
          code: "ACTION_ITEM_NOT_OPEN",
          message: "This action is not open",
          ...(current ? { item: mapActionItem(current) } : {}),
        }, 409, request, env);
      }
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
