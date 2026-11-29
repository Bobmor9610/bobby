import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { describe, it } from "node:test";
import { createOrderMessageSender } from "../src/services/orderMessagesService.js";

const KEY = "5f0b6a3e-8c1d-4e2f-9a7b-1c2d3e4f5a6b";
const json = (data, status) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const map = (row) => ({ id: String(row.id), message: row.body });

function sender({ actor = { sub: "7", role: "technician" }, access = true, insert, rows = [{ id: 1, body: "old" }], dispatch } = {}) {
  const calls = { insert: [], errors: [], dispatched: [] };
  const send = createOrderMessageSender({
    requireRoles: async () => actor,
    readServiceOrderById: async (_env, id) => (id === 404 ? null : { id, technicianId: 3 }),
    canActorAccessOrderConversation: async () => access,
    resolveOrderNumericId: (order) => order.id,
    readJson: async (request) => request.json(),
    insertOrderMessageRow: async (...args) => {
      calls.insert.push(args);
      return insert ? insert(...args) : { id: 2, body: args[3], replayed: false };
    },
    readOrderMessageRows: async () => rows,
    mapOrderMessageRow: map,
    json,
    dispatchPushOutbox: async (_env, payload) => { calls.dispatched.push(payload); if (dispatch) await dispatch(payload); },
    log: { error: (...args) => calls.errors.push(args), warn: (...args) => calls.errors.push(args) },
  });
  return { send, calls };
}

const post = (body, key) => new Request("https://api.example.test/api/operations/orders/12/messages", {
  method: "POST",
  headers: { "content-type": "application/json", ...(key === undefined ? {} : { "idempotency-key": key }) },
  body: JSON.stringify(body),
});

describe("order message sending", () => {
  it("stores a keyed message once and answers 201 with the stored row", async () => {
    const { send, calls } = sender();
    const response = await send(post({ message: "  On my way " }, KEY.toUpperCase()), "12", {});
    assert.equal(response.status, 201);
    const payload = await response.json();
    assert.deepEqual(payload.sent, { id: "2", message: "On my way" });
    assert.equal(payload.replayed, false);
    assert.equal(calls.insert[0][3], "On my way");
    assert.equal(calls.insert[0][4], KEY, "key is normalized to lower case");
  });

  it("answers 200 for a replay of the same key", async () => {
    const { send } = sender({ insert: () => ({ id: 2, body: "On my way", replayed: true }) });
    const response = await send(post({ message: "On my way" }, KEY), "12", {});
    assert.equal(response.status, 200);
    assert.equal((await response.json()).replayed, true);
  });

  it("keeps the unkeyed web behaviour: no key, long text cut to 2000", async () => {
    const { send, calls } = sender();
    const response = await send(post({ message: "x".repeat(2500) }), "12", {});
    assert.equal(response.status, 201);
    assert.equal(calls.insert[0][4], null);
    assert.equal(calls.insert[0][3].length, 2000);
  });

  it("refuses a keyed message over 2000 characters instead of cutting it", async () => {
    const { send, calls } = sender();
    const response = await send(post({ message: "x".repeat(2001) }, KEY), "12", {});
    assert.equal(response.status, 400);
    assert.equal((await response.json()).code, "ORDER_MESSAGE_TOO_LONG");
    assert.equal(calls.insert.length, 0);
  });

  it("rejects malformed keys and empty or non-text messages before any write", async () => {
    const { send, calls } = sender();
    for (const [body, key, code] of [
      [{ message: "hi" }, "not-a-uuid", "ORDER_MESSAGE_IDEMPOTENCY_INVALID"],
      [{ message: "hi" }, "", "ORDER_MESSAGE_IDEMPOTENCY_INVALID"],
      [{ message: "   " }, KEY, "ORDER_MESSAGE_REQUIRED"],
      [{ message: { text: "hi" } }, KEY, "ORDER_MESSAGE_REQUIRED"],
    ]) {
      const response = await send(post(body, key), "12", {});
      assert.equal(response.status, 400, code);
      assert.equal((await response.json()).code, code);
    }
    assert.equal(calls.insert.length, 0);
  });

  it("maps a reused key to 409 and hides database errors behind 503", async () => {
    const reused = sender({ insert: () => { throw new Error("P0001: ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED"); } });
    const conflict = await reused.send(post({ message: "other" }, KEY), "12", {});
    assert.equal(conflict.status, 409);
    assert.equal((await conflict.json()).code, "ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED");

    const broken = sender({ insert: () => { throw new Error("relation secret_table does not exist"); } });
    const unavailable = await broken.send(post({ message: "hi" }, KEY), "12", {});
    assert.equal(unavailable.status, 503);
    const text = await unavailable.text();
    assert.match(text, /ORDER_MESSAGES_UNAVAILABLE/);
    assert.doesNotMatch(text, /secret_table/);
    assert.equal(broken.calls.errors.length, 1);
  });

  it("checks authentication, the order and conversation access before writing", async () => {
    assert.equal((await sender({ actor: null }).send(post({ message: "hi" }, KEY), "12", {})).status, 401);
    const missing = sender();
    assert.equal((await missing.send(post({ message: "hi" }, KEY), "404", {})).status, 404);
    const denied = sender({ access: false });
    assert.equal((await denied.send(post({ message: "hi" }, KEY), "12", {})).status, 403);
    assert.equal(missing.calls.insert.length + denied.calls.insert.length, 0);
  });

  it("still answers success when only the re-read fails", async () => {
    const { send } = sender({ rows: null });
    const flaky = createOrderMessageSender({
      requireRoles: async () => ({ sub: "7", role: "technician" }),
      readServiceOrderById: async () => ({ id: 12 }),
      canActorAccessOrderConversation: async () => true,
      resolveOrderNumericId: () => 12,
      readJson: async (request) => request.json(),
      insertOrderMessageRow: async () => ({ id: 9, body: "hi", replayed: false }),
      readOrderMessageRows: async () => { throw new Error("read failed"); },
      mapOrderMessageRow: map,
      json,
    });
    const response = await flaky(post({ message: "hi" }, KEY), "12", {});
    assert.equal(response.status, 201);
    assert.deepEqual((await response.json()).messages, []);
    assert.ok(send);
  });
});

describe("order message push dispatch", () => {
  it("dispatches the committed push intents of a new message, never of a replay", async () => {
    const fresh = sender({ insert: (...args) => ({ id: 2, body: args[3], replayed: false, deliveryOutboxIds: [41, 42] }) });
    assert.equal((await fresh.send(post({ message: "hi" }, KEY), "12", {})).status, 201);
    assert.deepEqual(fresh.calls.dispatched, [{ outboxIds: [41, 42] }]);

    const replay = sender({ insert: (...args) => ({ id: 2, body: args[3], replayed: true, deliveryOutboxIds: [] }) });
    assert.equal((await replay.send(post({ message: "hi" }, KEY), "12", {})).status, 200);
    assert.deepEqual(replay.calls.dispatched, []);
  });

  it("keeps a saved message successful when the queue dispatch fails", async () => {
    const { send, calls } = sender({
      insert: (...args) => ({ id: 2, body: args[3], replayed: false, deliveryOutboxIds: [41] }),
      dispatch: async () => { throw new Error("queue down"); },
    });
    assert.equal((await send(post({ message: "hi" }, KEY), "12", {})).status, 201);
    assert.equal(calls.errors.length, 1);
  });

  it("maps a database access refusal to 403", async () => {
    const { send } = sender({ insert: () => { const error = new Error("order message access denied"); error.code = "42501"; throw error; } });
    const response = await send(post({ message: "hi" }, KEY), "12", {});
    assert.equal(response.status, 403);
    assert.equal((await response.json()).code, "ORDER_ACCESS_REQUIRED");
  });
});

describe("order message idempotency migration", () => {
  it("is additive, keeps the six-argument call working and stays service-role only", async () => {
    const sql = await readFile(new URL("../../supabase/migrations/20261129190000_order_message_idempotency.sql", import.meta.url), "utf8");
    assert.match(sql, /add column if not exists client_message_id uuid/i);
    assert.match(sql, /create unique index if not exists \w+\s+on public\.order_messages \(actor_user_id, client_message_id\)\s+where client_message_id is not null/i);
    assert.match(sql, /p_client_message_id uuid default null/i);
    assert.match(sql, /pg_advisory_xact_lock/i);
    assert.match(sql, /ORDER_MESSAGE_IDEMPOTENCY_KEY_REUSED/);
    assert.match(sql, /security invoker/i);
    assert.match(sql, /set search_path = ''/i);
    assert.match(sql, /from public,\s*anon,\s*authenticated/i);
    assert.doesNotMatch(sql, /security definer/i);
  });

  it("keeps the 2026-11-15 recipients and push intents, and a replay notifies nobody", async () => {
    const sql = await readFile(new URL("../../supabase/migrations/20261129190000_order_message_idempotency.sql", import.meta.url), "utf8");
    assert.match(sql, /create_operational_notification\(recipient\.id/);
    assert.match(sql, /'deliveryOutboxIds',delivery_ids/);
    assert.match(sql, /'replayed',true,'deliveryOutboxIds','\[\]'::jsonb/);
    assert.match(sql, /order message access denied' using errcode='42501'/);
    // The replay check runs after the actor and access checks, never before them.
    assert.ok(sql.indexOf("order message access denied") < sql.indexOf("pg_advisory_xact_lock"));
  });
});
