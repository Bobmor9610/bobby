import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createEndOfDayActionItemsService, mapActionItem } from "../src/services/endOfDayActionItemsService.js";

const json = (data, status) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const request = (body) => new Request("https://x/api/operations/end-of-day-action-items/5", { method: "PATCH", body: JSON.stringify(body) });

function service({ actor = { sub: "3", role: "operations_manager" }, closed = { id: 5, status: "done" }, current = { id: 5, status: "done", manager_technician_id: 10, closed_at: "2026-11-29T10:00:00Z" }, reads = [] } = {}) {
  const audits = [];
  const svc = createEndOfDayActionItemsService({
    requireRoles: async () => actor,
    readJson: (r) => r.json(),
    json,
    getDatabase: () => ({ operations: {
      closeEndOfDayActionItem: async () => closed,
      getEndOfDayActionItem: async ({ id }) => { reads.push(id); return current; },
    } }),
    writeAuditLog: async (...args) => audits.push(args),
  });
  return { svc, audits, reads };
}

describe("end-of-day action items", () => {
  it("closes an open item and audits it", async () => {
    const { svc, audits } = service();
    const response = await svc.close(request({ status: "done", note: "ok" }), "5", {});
    assert.equal(response.status, 200);
    assert.equal(audits.length, 1);
    const [, , event] = audits[0];
    assert.equal(event.action, "end_of_day_action_item_closed");
    assert.equal(event.targetId, "5");
    assert.equal(event.actor.id, 3);
  });
  it("answers 409 with the current item when it was already done", async () => {
    const { svc, audits } = service({ closed: null });
    const response = await svc.close(request({ status: "done" }), "5", {});
    assert.equal(response.status, 409);
    const body = await response.json();
    assert.equal(body.code, "ACTION_ITEM_NOT_OPEN");
    assert.equal(body.item.id, 5);
    assert.equal(body.item.status, "done");
    assert.equal(body.item.closedAt, "2026-11-29T10:00:00Z");
    assert.equal(audits.length, 0);
  });
  it("answers 404 when the item does not exist", async () => {
    const { svc, audits, reads } = service({ closed: null, current: null });
    const response = await svc.close(request({ status: "done" }), "5", {});
    assert.equal(response.status, 404);
    assert.equal((await response.json()).code, "ACTION_ITEM_NOT_FOUND");
    assert.deepEqual(reads, [5]);
    assert.equal(audits.length, 0);
  });
  it("does not read the row back on a successful close", async () => {
    const { svc, reads } = service();
    assert.equal((await svc.close(request({ status: "done" }), "5", {})).status, 200);
    assert.deepEqual(reads, []);
  });
  it("refuses other roles and bad input", async () => {
    assert.equal((await service({ actor: null }).svc.close(request({ status: "done" }), "5", {})).status, 403);
    assert.equal((await service().svc.close(request({ status: "open" }), "5", {})).status, 400);
    assert.equal((await service().svc.close(request({ status: "done" }), "x", {})).status, 400);
  });
  it("propagates an over-limit body error instead of answering 400", async () => {
    const tooLarge = Object.assign(new Error("too large"), { status: 413 });
    const svc = createEndOfDayActionItemsService({
      requireRoles: async () => ({ sub: "3" }),
      readJson: async () => { throw tooLarge; },
      json,
      getDatabase: () => ({}),
      writeAuditLog: async () => {},
    });
    await assert.rejects(svc.close(request({ status: "done" }), "5", {}), (error) => error === tooLarge);
  });
  it("maps the embedded manager name", () => {
    assert.equal(mapActionItem({ id: 2, manager_technician_id: 11, manager: { name: " Manager Beta " }, status: "open" }).managerName, "Manager Beta");
  });
  it("maps rows to the API shape", () => {
    assert.deepEqual(mapActionItem({ id: 1, manager_technician_id: 10, corrective_action: "c", explanation: "e", responsible_person: "r", follow_up_date: "2026-11-30", status: "open", operational_date: "2026-11-29", closed_at: null, closing_note: "" }), {
      id: 1, managerKey: "10", managerName: "", explanation: "e", correctiveAction: "c", responsiblePerson: "r", followUpDate: "2026-11-30", status: "open", operationalDate: "2026-11-29", closedAt: null, closingNote: "",
    });
  });
});
