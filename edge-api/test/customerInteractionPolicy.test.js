import assert from "node:assert/strict";
import test from "node:test";
import {
  buildInteractionFingerprintInput,
  decodeInteractionCursor,
  encodeInteractionCursor,
  normalizeEngagementSubject,
  normalizeFollowUpCommand,
  normalizeInteractionCommand,
} from "../src/services/customerInteractionPolicy.js";

const interaction = {
  channel: "whatsapp",
  direction: "outbound",
  outcome: "no_answer",
  idempotencyKey: "engagement-attempt-0001",
  occurredAt: "2026-09-03T09:00:00.000Z",
};

test("project-school subjects require both IDs", () => {
  assert.deepEqual(normalizeEngagementSubject("project-site", "18", "7"), {
    kind: "project-site", id: 18, projectId: 7,
  });
  assert.throws(() => normalizeEngagementSubject("project-site", "18", ""), /projectId/i);
});

test("subject normalization rejects unknown kinds and unsafe IDs", () => {
  assert.deepEqual(normalizeEngagementSubject("order", "42"), { kind: "order", id: 42 });
  assert.deepEqual(normalizeEngagementSubject("complaint", "9"), { kind: "complaint", id: 9 });
  assert.throws(() => normalizeEngagementSubject("feedback", "9"), /kind/i);
  assert.throws(() => normalizeEngagementSubject("order", "0"), /id/i);
  assert.throws(() => normalizeEngagementSubject("order", "1.5"), /id/i);
  assert.throws(() => normalizeEngagementSubject("order", "9007199254740992"), /id/i);
});

test("interaction input never infers success from opening a channel", () => {
  assert.throws(() => normalizeInteractionCommand({ channel: "whatsapp" }), /outcome/i);
  assert.equal(normalizeInteractionCommand(interaction).outcome, "no_answer");
});

test("interaction normalization returns bounded camelCase fields", () => {
  assert.deepEqual(normalizeInteractionCommand({
    ...interaction,
    channel: " WhatsApp ",
    contactPersonName: "  Mona  ",
    contactPhone: "0501 234 567",
    internalNote: "  Internal note  ",
    publicNote: "  Public note  ",
    completeFollowUpId: "12",
    completeFollowUpVersion: "0",
    nextFollowUp: {
      dueAt: "2026-09-04T06:00:00.000Z",
      reason: "  Retry call  ",
      priority: " URGENT ",
    },
  }), {
    channel: "whatsapp",
    direction: "outbound",
    outcome: "no_answer",
    contactPersonName: "Mona",
    contactPhoneLast4: "4567",
    internalNote: "Internal note",
    publicNote: "Public note",
    occurredAt: "2026-09-03T09:00:00.000Z",
    idempotencyKey: "engagement-attempt-0001",
    completeFollowUpId: 12,
    completeFollowUpVersion: 0,
    nextFollowUp: {
      dueAt: "2026-09-04T06:00:00.000Z",
      reason: "Retry call",
      priority: "urgent",
    },
  });
});

test("interaction normalization rejects values outside migration allowlists and limits", () => {
  assert.throws(() => normalizeInteractionCommand({ ...interaction, channel: "telegram" }), /channel/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, direction: "sideways" }), /direction/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, outcome: "opened" }), /outcome/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, contactPhone: "123" }), /phone/i);
  assert.throws(() => normalizeInteractionCommand({
    ...interaction,
    contactPersonName: `${"a".repeat(200)} `,
  }), /contactPersonName/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, internalNote: "a".repeat(4001) }), /internalNote/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, publicNote: "a".repeat(2001) }), /publicNote/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, idempotencyKey: "too-short" }), /idempotencyKey/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, occurredAt: "2026-02-30T09:00:00.000Z" }), /occurredAt/i);
});

test("interaction follow-up completion requires its version and a valid next follow-up", () => {
  assert.throws(() => normalizeInteractionCommand({ ...interaction, completeFollowUpId: 12 }), /completeFollowUpVersion/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, completeFollowUpVersion: 0 }), /completeFollowUpId/i);
  assert.throws(() => normalizeInteractionCommand({ ...interaction, completeFollowUpId: 12, completeFollowUpVersion: -1 }), /completeFollowUpVersion/i);
  assert.throws(() => normalizeInteractionCommand({
    ...interaction,
    nextFollowUp: { dueAt: "2026-02-30T09:00:00.000Z", reason: "Retry", priority: "normal" },
  }), /dueAt/i);
  assert.throws(() => normalizeInteractionCommand({
    ...interaction,
    nextFollowUp: { dueAt: "2026-09-04T06:00:00.000Z", reason: "", priority: "normal" },
  }), /reason/i);
});

test("follow-up updates require a non-negative version and valid command fields", () => {
  assert.deepEqual(normalizeFollowUpCommand({
    expectedVersion: "0",
    status: " OPEN ",
    dueAt: "2026-09-04T06:00:00.000Z",
    reason: "  Retry call  ",
    priority: " URGENT ",
    assignedUserId: "6",
  }), {
    expectedVersion: 0,
    status: "open",
    dueAt: "2026-09-04T06:00:00.000Z",
    reason: "Retry call",
    priority: "urgent",
    assignedUserId: 6,
  });
  assert.throws(() => normalizeFollowUpCommand({ expectedVersion: -1 }), /expectedVersion/i);
  assert.throws(() => normalizeFollowUpCommand({ expectedVersion: 0, status: "paused" }), /status/i);
  assert.throws(() => normalizeFollowUpCommand({ expectedVersion: 0, status: "open", dueAt: "invalid" }), /dueAt/i);
});

test("history cursors round-trip occurrence time and id", () => {
  const cursor = encodeInteractionCursor({ occurredAt: "2026-09-03T09:00:00.000Z", id: 44 });
  assert.match(cursor, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeInteractionCursor(cursor), { occurredAt: "2026-09-03T09:00:00.000Z", id: 44 });
});

test("history cursors reject malformed and unsafe values", () => {
  assert.throws(() => encodeInteractionCursor({ occurredAt: "bad", id: 44 }), /occurredAt/i);
  assert.throws(() => encodeInteractionCursor({ occurredAt: "2026-09-03T09:00:00.000Z", id: 0 }), /id/i);
  assert.throws(() => decodeInteractionCursor("not/base64"), /cursor/i);
  assert.throws(() => decodeInteractionCursor("a"), /cursor/i);
  assert.throws(() => decodeInteractionCursor("AAAAA"), /cursor/i);
  const missingId = Buffer.from(JSON.stringify({ occurredAt: "2026-09-03T09:00:00.000Z" })).toString("base64url");
  assert.throws(() => decodeInteractionCursor(missingId), /id/i);
  const badOccurredAt = Buffer.from(JSON.stringify({ occurredAt: "bad", id: 44 })).toString("base64url");
  assert.throws(() => decodeInteractionCursor(badOccurredAt), /occurredAt/i);
});

test("fingerprint input uses a fixed key order without hashing", () => {
  const command = {
    subject: { kind: "order", id: 42 },
    ...normalizeInteractionCommand(interaction),
  };
  assert.equal(buildInteractionFingerprintInput(command), JSON.stringify({
    subject: { kind: "order", id: 42 },
    channel: "whatsapp",
    direction: "outbound",
    outcome: "no_answer",
    contactPersonName: "",
    contactPhoneLast4: "",
    internalNote: "",
    publicNote: "",
    occurredAt: "2026-09-03T09:00:00.000Z",
    completeFollowUpId: null,
    completeFollowUpVersion: null,
    nextFollowUp: null,
  }));
});
