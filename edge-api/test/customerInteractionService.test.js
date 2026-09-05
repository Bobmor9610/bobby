import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildInteractionFingerprintInput, decodeInteractionCursor, normalizeEngagementSubject, normalizeInteractionCommand } from "../src/services/customerInteractionPolicy.js";
import {
  CUSTOMER_ENGAGEMENT_MAX_JSON_BYTES,
  createCustomerInteractionService,
} from "../src/services/customerInteractionService.js";

function json(data, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "content-type": "application/json",
    },
  });
}

function makeRequest(path, { method = "GET", body, headers = {} } = {}) {
  return new Request(`https://api.example.test${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function makeStreamingRequest(path, chunks, { method = "POST", headers = {} } = {}) {
  const encodedChunks = chunks.map((chunk) => (
    chunk instanceof Uint8Array ? chunk : new TextEncoder().encode(String(chunk))
  ));
  let index = 0;
  let canceled = false;
  const body = new ReadableStream({
    pull(controller) {
      if (index >= encodedChunks.length) {
        controller.close();
        return;
      }
      controller.enqueue(encodedChunks[index]);
      index += 1;
    },
    cancel() {
      canceled = true;
    },
  });
  return {
    request: new Request(`https://api.example.test${path}`, {
      method,
      headers,
      body,
      duplex: "half",
    }),
    wasCanceled: () => canceled,
  };
}

async function sha256Hex(value) {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

function interactionRow(overrides = {}) {
  return {
    id: 11,
    service_order_id: 42,
    complaint_case_id: null,
    project_id: null,
    project_site_id: null,
    project_site_type: "school",
    channel: "call",
    direction: "outbound",
    outcome: "answered",
    contact_person_name: "Mona",
    contact_phone_last4: "4567",
    internal_note: "Internal note",
    public_note: "Public note",
    actor_user_id: 8,
    idempotency_key: "engagement-attempt-0001",
    request_fingerprint: "a".repeat(64),
    occurred_at: "2026-09-03T08:30:00.000Z",
    created_at: "2026-09-03T08:31:00.000Z",
    ...overrides,
  };
}

function expectedInteractionDto(overrides = {}) {
  return {
    id: 11,
    serviceOrderId: 42,
    complaintCaseId: null,
    projectId: null,
    projectSiteId: null,
    channel: "call",
    direction: "outbound",
    outcome: "answered",
    contactPersonName: "Mona",
    contactPhoneLast4: "4567",
    internalNote: "Internal note",
    publicNote: "Public note",
    actorUserId: 8,
    occurredAt: "2026-09-03T08:30:00.000Z",
    createdAt: "2026-09-03T08:31:00.000Z",
    ...overrides,
  };
}

function setupService(overrides = {}) {
  const calls = { list: [], record: [], update: [] };
  const actor = overrides.actor ?? {
    id: 8,
    sub: "8",
    role: overrides.role ?? "customer_service",
    name: "Customer Service",
    email: "customer.service@example.test",
  };

  const store = {
    listInteractions: async (payload) => {
      if (!overrides.listInteractions) calls.list.push(payload);
      if (overrides.listInteractions) return overrides.listInteractions(payload);
      return overrides.listResult ?? { results: [], hasMore: false };
    },
    recordInteraction: async (payload) => {
      if (!overrides.recordInteraction) calls.record.push(payload);
      if (overrides.recordInteraction) return overrides.recordInteraction(payload);
      return overrides.recordResult ?? { outcome: "created", interaction_id: 31, completed_follow_up_id: 77, next_follow_up_id: 88 };
    },
    updateFollowUp: async (payload) => {
      if (!overrides.updateFollowUp) calls.update.push(payload);
      if (overrides.updateFollowUp) return overrides.updateFollowUp(payload);
      return overrides.updateResult ?? { outcome: "updated", follow_up_id: 77, version: 4 };
    },
    ...(overrides.store || {}),
  };

  const deps = {
    json,
    requireRoles: overrides.requireRoles ?? (async (_request, _env, roles) => (roles.includes(actor.role) ? actor : null)),
    readActiveUser: overrides.readActiveUser ?? (async () => overrides.activeUser ?? actor),
    getDatabase: overrides.getDatabase ?? (() => ({ customerEngagement: store })),
  };
  if (overrides.parseJson) deps.parseJson = overrides.parseJson;
  const service = createCustomerInteractionService(deps);

  return { service, calls, actor, store };
}

function recordRequest(service) {
  return service.recordInteraction(
    makeRequest("/api/customer-service/subjects/order/42/interactions", {
      method: "POST",
      body: {
        channel: "call",
        direction: "outbound",
        outcome: "no_answer",
        occurredAt: "2026-09-03T09:00:00.000Z",
        idempotencyKey: "engagement-attempt-0001",
      },
    }),
    "order",
    "42",
    new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
    {},
  );
}

function followUpRequest(service) {
  return service.updateFollowUp(
    makeRequest("/api/customer-service/follow-ups/77", {
      method: "PUT",
      body: {
        expectedVersion: 3,
        status: "open",
        dueAt: "2026-09-04T06:00:00.000Z",
        reason: "Retry call",
        priority: "normal",
        assignedUserId: 8,
      },
    }),
    "77",
    {},
  );
}

function listRequest(service) {
  return service.listInteractions(
    makeRequest("/api/customer-service/subjects/order/42/interactions"),
    "order",
    "42",
    new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
    {},
  );
}

describe("customer interaction service", () => {
  it("returns 401 for unauthenticated reads", async () => {
    const { service, calls } = setupService({
      requireRoles: async () => null,
      readActiveUser: async () => null,
      store: {
        listInteractions: async () => {
          throw new Error("adapter should not be called");
        },
      },
    });

    const response = await service.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { message: "Authentication required" });
    assert.equal(calls.list.length, 0);
  });

  it("returns 403 for an authenticated user with an unrelated role", async () => {
    const { service } = setupService({
      requireRoles: async () => null,
      readActiveUser: async () => ({ id: 9, sub: "9", role: "technician" }),
    });

    const response = await service.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(response.status, 403);
    assert.deepEqual(await response.json(), { message: "Customer engagement access required" });
  });

  it("lets operations managers list interactions but blocks writes", async () => {
    const { service, calls } = setupService({
      actor: { id: 12, sub: "12", role: "operations_manager", name: "Ops", email: "ops@example.test" },
      readActiveUser: async () => ({ id: 12, sub: "12", role: "operations_manager", name: "Ops", email: "ops@example.test" }),
      store: {
        listInteractions: async (payload) => {
          calls.list.push(payload);
          return { results: [], hasMore: false };
        },
        recordInteraction: async () => {
          throw new Error("write adapter should not be called");
        },
      },
    });

    const listResponse = await service.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    const writeResponse = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body: {
          channel: "call",
          direction: "outbound",
          outcome: "no_answer",
          occurredAt: "2026-09-03T09:00:00.000Z",
          idempotencyKey: "engagement-attempt-0001",
        },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(listResponse.status, 200);
    assert.equal(calls.list.length, 1);
    assert.equal(writeResponse.status, 403);
  });

  it("lets customer service list and record interactions with hashed fingerprints", async () => {
    const body = {
      channel: "call",
      direction: "outbound",
      outcome: "no_answer",
      contactPersonName: "  Mona  ",
      contactPhone: "0501 234 567",
      internalNote: "  Internal note  ",
      publicNote: "  Public note  ",
      occurredAt: "2026-09-03T09:00:00.000Z",
      idempotencyKey: "engagement-attempt-0001",
      nextFollowUp: {
        dueAt: "2026-09-04T06:00:00.000Z",
        reason: " Retry call ",
        priority: " normal ",
      },
    };
    const { service, calls } = setupService({
      store: {
        listInteractions: async () => ({ results: [interactionRow({ id: 7 })], hasMore: false }),
      },
    });
    const listResponse = await service.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );
    assert.equal(listResponse.status, 200);

    const response = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body,
        headers: {
          "x-request-id": "req-record",
          "cf-connecting-ip": "192.0.2.44",
          "user-agent": "customer-service-test/1.0",
        },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    const recorded = calls.record[0];
    const expectedCommand = {
      subject: normalizeEngagementSubject("order", "42"),
      ...normalizeInteractionCommand(body),
    };

    assert.equal(response.status, 201);
    assert.equal(recorded.actorRole, "customer_service");
    assert.equal(recorded.actorUserId, 8);
    assert.equal(recorded.contactPhoneLast4, "4567");
    assert.equal(recorded.contactPhone, undefined);
    assert.deepEqual(recorded.requestMetadata, {
      requestId: "req-record",
      ipAddress: "192.0.2.44",
      userAgent: "customer-service-test/1.0",
    });
    assert.equal(recorded.requestFingerprint, await sha256Hex(buildInteractionFingerprintInput(expectedCommand)));
  });

  it("returns 400 for malformed interaction bodies without calling the adapter", async () => {
    let called = false;
    const { service } = setupService({
      store: {
        recordInteraction: async () => {
          called = true;
          throw new Error("adapter should not be called");
        },
      },
    });

    const response = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body: { channel: "call" },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(response.status, 400);
    assert.equal(called, false);
  });

  it("rejects oversized declared POST and PUT JSON bodies with 413 before persistence", async () => {
    const { service, calls } = setupService();
    const recordResponse = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body: {},
        headers: { "content-length": String(CUSTOMER_ENGAGEMENT_MAX_JSON_BYTES + 1) },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );
    const updateResponse = await service.updateFollowUp(
      makeRequest("/api/customer-service/follow-ups/77", {
        method: "PUT",
        body: {},
        headers: { "content-length": String(CUSTOMER_ENGAGEMENT_MAX_JSON_BYTES + 1) },
      }),
      "77",
      {},
    );

    for (const response of [recordResponse, updateResponse]) {
      assert.equal(response.status, 413);
      assert.deepEqual(await response.json(), {
        message: "Customer engagement request is too large",
        code: "CUSTOMER_ENGAGEMENT_REQUEST_TOO_LARGE",
      });
    }
    assert.equal(calls.record.length, 0);
    assert.equal(calls.update.length, 0);
  });

  it("enforces the actual JSON byte limit without a trustworthy Content-Length", async () => {
    for (const headers of [{}, { "content-length": "false" }, { "content-length": "2" }]) {
      const streamed = makeStreamingRequest(
        "/api/customer-service/subjects/order/42/interactions",
        ["{\"padding\":\"", "x".repeat(CUSTOMER_ENGAGEMENT_MAX_JSON_BYTES), "\"}"],
        { headers },
      );
      const { service, calls } = setupService();
      const response = await service.recordInteraction(
        streamed.request,
        "order",
        "42",
        new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
        {},
      );

      assert.equal(response.status, 413);
      assert.equal(streamed.wasCanceled(), true);
      assert.equal(calls.record.length, 0);
    }
  });

  it("returns a safe 400 for malformed bounded JSON", async () => {
    const { service, calls } = setupService();
    const response = await service.updateFollowUp(
      makeStreamingRequest("/api/customer-service/follow-ups/77", ["{not-json"], { method: "PUT" }).request,
      "77",
      {},
    );

    assert.equal(response.status, 400);
    assert.deepEqual(await response.json(), {
      message: "Customer engagement request is invalid",
      code: "CUSTOMER_ENGAGEMENT_REQUEST_INVALID",
    });
    assert.equal(calls.update.length, 0);
  });

  it("reads a valid bounded JSON body once and keeps parsing injectable", async () => {
    let parseCount = 0;
    const { service, calls } = setupService({
      parseJson: (text) => {
        parseCount += 1;
        return JSON.parse(text);
      },
    });
    const response = await recordRequest(service);

    assert.equal(response.status, 201);
    assert.equal(parseCount, 1);
    assert.equal(calls.record.length, 1);
  });

  it("fails closed with 503 when the database provider has no customer engagement adapter", async () => {
    const { service } = setupService({
      getDatabase: () => ({
        customerEngagement: null,
        d1: {
          listInteractions: async () => {
            throw new Error("fallback should not be used");
          },
        },
      }),
    });

    const response = await service.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { message: "Customer engagement storage is unavailable" });
  });

  it("maps interaction idempotency conflicts to 409", async () => {
    const { service } = setupService({
      store: {
        recordInteraction: async () => {
          const error = new Error("INTERACTION_IDEMPOTENCY_CONFLICT");
          error.code = "P0001";
          throw error;
        },
      },
    });

    const response = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body: {
          channel: "call",
          direction: "outbound",
          outcome: "no_answer",
          occurredAt: "2026-09-03T09:00:00.000Z",
          idempotencyKey: "engagement-attempt-0001",
        },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      message: "Customer interaction already recorded",
      code: "INTERACTION_IDEMPOTENCY_CONFLICT",
    });
  });

  it("returns replayed interaction ids with 200 and strips unexpected RPC fields", async () => {
    const { service } = setupService({
      recordResult: {
        outcome: "replayed",
        interaction_id: 31,
        completed_follow_up_id: 77,
        next_follow_up_id: 88,
        provider_debug: "must not cross the service boundary",
      },
    });

    const response = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body: {
          channel: "call",
          direction: "outbound",
          outcome: "no_answer",
          occurredAt: "2026-09-03T09:00:00.000Z",
          idempotencyKey: "engagement-attempt-0001",
        },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      outcome: "replayed",
      interaction_id: 31,
      completed_follow_up_id: 77,
      next_follow_up_id: 88,
    });
  });

  it("maps missing interaction subjects and follow-ups to 404", async () => {
    const subjectService = setupService({
      recordInteraction: async () => {
        const error = new Error("Supabase rpc/record_customer_interaction read failed: CUSTOMER_ENGAGEMENT_SUBJECT_NOT_FOUND");
        error.code = "P0002";
        throw error;
      },
    }).service;
    const followUpService = setupService({ updateResult: { outcome: "not_found" } }).service;

    const subjectResponse = await subjectService.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body: {
          channel: "call",
          direction: "outbound",
          outcome: "no_answer",
          occurredAt: "2026-09-03T09:00:00.000Z",
          idempotencyKey: "engagement-attempt-0001",
        },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );
    const followUpResponse = await followUpService.updateFollowUp(
      makeRequest("/api/customer-service/follow-ups/77", {
        method: "PUT",
        body: {
          expectedVersion: 3,
          status: "open",
          dueAt: "2026-09-04T06:00:00.000Z",
          reason: "Retry call",
          priority: "normal",
          assignedUserId: 8,
        },
      }),
      "77",
      {},
    );

    assert.equal(subjectResponse.status, 404);
    assert.deepEqual(await subjectResponse.json(), {
      message: "Customer engagement subject not found",
      code: "CUSTOMER_ENGAGEMENT_SUBJECT_NOT_FOUND",
    });
    assert.equal(followUpResponse.status, 404);
    assert.deepEqual(await followUpResponse.json(), {
      message: "Follow-up not found",
      code: "CUSTOMER_FOLLOW_UP_NOT_FOUND",
    });
  });

  it("maps follow-up version conflicts to 409 and returns the current version", async () => {
    const { service, calls } = setupService({
      store: {
        updateFollowUp: async (payload) => {
          calls.update.push(payload);
          return {
            outcome: "version_conflict",
            code: "FOLLOW_UP_VERSION_CONFLICT",
            follow_up_id: 77,
            version: 4,
          };
        },
      },
    });

    const response = await service.updateFollowUp(
      makeRequest("/api/customer-service/follow-ups/77", {
        method: "PATCH",
        body: {
          expectedVersion: 3,
          status: "open",
          dueAt: "2026-09-04T06:00:00.000Z",
          reason: " Retry call ",
          priority: " normal ",
          assignedUserId: 8,
        },
        headers: {
          "x-request-id": "req-follow-up",
        },
      }),
      "77",
      {},
    );

    const payload = calls.update[0];
    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      outcome: "version_conflict",
      code: "FOLLOW_UP_VERSION_CONFLICT",
      follow_up_id: 77,
      currentVersion: 4,
    });
    assert.equal(payload.actorRole, "customer_service");
    assert.equal(payload.requestMetadata.requestId, "req-follow-up");
  });

  it("requires projectId for project-site interactions and passes it through", async () => {
    const { service, calls } = setupService({
      store: {
        listInteractions: async (payload) => {
          calls.list.push(payload);
          return {
            results: [interactionRow({
              service_order_id: null,
              project_id: 7,
              project_site_id: 18,
            })],
            hasMore: false,
          };
        },
      },
    });

    const missingProjectId = await service.listInteractions(
      makeRequest("/api/customer-service/subjects/project-site/18/interactions"),
      "project-site",
      "18",
      new URL("https://api.example.test/api/customer-service/subjects/project-site/18/interactions"),
      {},
    );
    const response = await service.listInteractions(
      makeRequest("/api/customer-service/subjects/project-site/18/interactions?projectId=7"),
      "project-site",
      "18",
      new URL("https://api.example.test/api/customer-service/subjects/project-site/18/interactions?projectId=7"),
      {},
    );

    assert.equal(missingProjectId.status, 400);
    assert.equal(response.status, 200);
    assert.deepEqual(calls.list[0].subject, { kind: "project-site", id: 18, projectId: 7 });
  });

  it("passes projectId through for project-site writes", async () => {
    const { service, calls } = setupService();

    const response = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/project-site/18/interactions?projectId=7", {
        method: "POST",
        body: {
          channel: "call",
          direction: "outbound",
          outcome: "no_answer",
          occurredAt: "2026-09-03T09:00:00.000Z",
          idempotencyKey: "engagement-attempt-0001",
        },
      }),
      "project-site",
      "18",
      new URL("https://api.example.test/api/customer-service/subjects/project-site/18/interactions?projectId=7"),
      {},
    );

    assert.equal(response.status, 201);
    assert.deepEqual(calls.record[0].subject, { kind: "project-site", id: 18, projectId: 7 });
  });

  it("returns a next cursor only when list results report more pages", async () => {
    const rows = [interactionRow()];
    const noCursorService = setupService({
      store: {
        listInteractions: async () => ({ results: rows, hasMore: false }),
      },
    }).service;
    const cursorService = setupService({
      store: {
        listInteractions: async () => ({ results: rows, hasMore: true }),
      },
    }).service;

    const noCursorResponse = await noCursorService.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );
    const cursorResponse = await cursorService.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    const noCursorBody = await noCursorResponse.json();
    const cursorBody = await cursorResponse.json();

    assert.equal(noCursorBody.nextCursor, undefined);
    assert.match(cursorBody.nextCursor, /^[A-Za-z0-9_-]+$/);
    assert.deepEqual(decodeInteractionCursor(cursorBody.nextCursor), {
      occurredAt: "2026-09-03T08:30:00.000Z",
      id: 11,
    });
    assert.ok(cursorBody.nextCursor.length <= 512);
  });

  it("preserves PostgreSQL microseconds in DTOs and the next-page cursor", async () => {
    const occurredAt = "2026-09-03T08:30:00.123456+00:00";
    const createdAt = "2026-09-03T08:31:00.654321+00:00";
    const { service } = setupService({
      listResult: {
        results: [interactionRow({ occurred_at: occurredAt, created_at: createdAt })],
        hasMore: true,
      },
    });

    const response = await listRequest(service);
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(body.results[0].occurredAt, occurredAt);
    assert.equal(body.results[0].createdAt, createdAt);
    assert.deepEqual(decodeInteractionCursor(body.nextCursor), { occurredAt, id: 11 });
  });

  it("lets an ordinary admin use all engagement operations with one database resolution each", async () => {
    const resolutions = [];
    const methodCalls = [];
    const customerEngagement = {
      listInteractions: async () => {
        methodCalls.push("list");
        return { results: [], hasMore: false };
      },
      recordInteraction: async (payload) => {
        methodCalls.push(["record", payload.actorRole]);
        return { outcome: "created", interaction_id: 31, completed_follow_up_id: null, next_follow_up_id: null };
      },
      updateFollowUp: async (payload) => {
        methodCalls.push(["update", payload.actorRole]);
        return { outcome: "updated", follow_up_id: 77, version: 4 };
      },
    };
    const { service } = setupService({
      actor: { id: 8, sub: "8", role: "admin", name: "Ordinary Admin", email: "admin@example.test" },
      getDatabase: () => {
        resolutions.push("resolved");
        return { customerEngagement };
      },
    });

    const listResponse = await listRequest(service);
    assert.equal(resolutions.length, 1);
    const recordResponse = await recordRequest(service);
    assert.equal(resolutions.length, 2);
    const updateResponse = await followUpRequest(service);
    assert.equal(resolutions.length, 3);

    assert.deepEqual([listResponse.status, recordResponse.status, updateResponse.status], [200, 201, 200]);
    assert.deepEqual(methodCalls, ["list", ["record", "admin"], ["update", "admin"]]);
    assert.deepEqual(await updateResponse.json(), { outcome: "updated", follow_up_id: 77, version: 4 });
  });

  it("maps every list row to a validated allowlisted interaction DTO", async () => {
    const { service } = setupService({
      listResult: {
        results: [interactionRow({
          provider_secret: "must not cross the service boundary",
          arbitrary_nested_value: { debug: true },
        })],
        hasMore: false,
      },
    });

    const response = await listRequest(service);

    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), {
      results: [expectedInteractionDto()],
      hasMore: false,
    });
  });

  it("fails closed for malformed list rows even when no next cursor is needed", async () => {
    const malformedRows = [
      interactionRow({ id: true }),
      interactionRow({ id: [11] }),
      interactionRow({ id: "11" }),
      interactionRow({ actor_user_id: false }),
      interactionRow({ occurred_at: "not-an-instant" }),
    ];

    for (const row of malformedRows) {
      const service = setupService({ listResult: { results: [row], hasMore: false } }).service;
      const response = await listRequest(service);
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), {
        message: "Unable to process customer engagement",
        code: "CUSTOMER_ENGAGEMENT_ERROR",
      });
    }
  });

  it("rejects boolean, array, and numeric-lookalike RPC result ids and versions", async () => {
    const malformedInteractionResults = [
      { outcome: "created", interaction_id: true, completed_follow_up_id: null, next_follow_up_id: null },
      { outcome: "created", interaction_id: [31], completed_follow_up_id: null, next_follow_up_id: null },
      { outcome: "created", interaction_id: "31", completed_follow_up_id: null, next_follow_up_id: null },
      { outcome: "created", interaction_id: 31, completed_follow_up_id: false, next_follow_up_id: null },
    ];
    const malformedFollowUpResults = [
      { outcome: "updated", follow_up_id: true, version: 4 },
      { outcome: "updated", follow_up_id: [77], version: 4 },
      { outcome: "updated", follow_up_id: "77", version: 4 },
      { outcome: "updated", follow_up_id: 77, version: false },
      { outcome: "updated", follow_up_id: 77, version: [4] },
      { outcome: "updated", follow_up_id: 77, version: "4" },
    ];
    const malformedConflictResults = [
      { outcome: "version_conflict", follow_up_id: null, version: 4 },
      { outcome: "version_conflict", follow_up_id: true, version: 4 },
      { outcome: "version_conflict", follow_up_id: 77, version: false },
      { outcome: "version_conflict", follow_up_id: 77, version: [4] },
      { outcome: "version_conflict", follow_up_id: 77, version: "4" },
    ];

    for (const recordResult of malformedInteractionResults) {
      const response = await recordRequest(setupService({ recordResult }).service);
      assert.equal(response.status, 500);
    }
    for (const updateResult of malformedFollowUpResults) {
      const response = await followUpRequest(setupService({ updateResult }).service);
      assert.equal(response.status, 500);
    }
    for (const updateResult of malformedConflictResults) {
      const response = await followUpRequest(setupService({ updateResult }).service);
      assert.equal(response.status, 500);
    }
  });

  it("returns 409 for a recognized version conflict without inventing a current version", async () => {
    const { service } = setupService({
      updateResult: {
        outcome: "version_conflict",
        code: "FOLLOW_UP_VERSION_CONFLICT",
        follow_up_id: 77,
      },
    });

    const response = await followUpRequest(service);

    assert.equal(response.status, 409);
    assert.deepEqual(await response.json(), {
      outcome: "version_conflict",
      code: "FOLLOW_UP_VERSION_CONFLICT",
      follow_up_id: 77,
    });
  });

  it("rejects oversized cursors without calling the adapter", async () => {
    let called = false;
    const { service } = setupService({
      store: {
        listInteractions: async () => {
          called = true;
          return { results: [], hasMore: false };
        },
      },
    });

    const oversizedCursor = "a".repeat(513);
    const response = await service.listInteractions(
      makeRequest(`/api/customer-service/subjects/order/42/interactions?cursor=${oversizedCursor}`),
      "order",
      "42",
      new URL(`https://api.example.test/api/customer-service/subjects/order/42/interactions?cursor=${oversizedCursor}`),
      {},
    );

    assert.equal(response.status, 400);
    assert.equal(called, false);
  });

  it("bounds trusted request metadata and ignores body-supplied metadata", async () => {
    const { service, calls } = setupService();
    const response = await service.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        headers: {
          "x-request-id": `req-${"r".repeat(150)}`,
          "cf-connecting-ip": `192.0.2.44${"0".repeat(100)}`,
          "user-agent": `agent/${"u".repeat(600)}`,
        },
        body: {
          channel: "call",
          direction: "outbound",
          outcome: "no_answer",
          occurredAt: "2026-09-03T09:00:00.000Z",
          idempotencyKey: "engagement-attempt-0001",
          actorRole: "admin",
          contactPhone: "+966 50 123 4567",
          requestMetadata: { ipAddress: "203.0.113.99", providerSecret: "do-not-copy" },
        },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    assert.equal(response.status, 201);
    assert.equal(calls.record[0].actorRole, "customer_service");
    assert.equal(calls.record[0].contactPhoneLast4, "4567");
    assert.equal(calls.record[0].contactPhone, undefined);
    assert.deepEqual(Object.keys(calls.record[0].requestMetadata).sort(), ["ipAddress", "requestId", "userAgent"]);
    assert.equal(calls.record[0].requestMetadata.requestId.length, 100);
    assert.equal(calls.record[0].requestMetadata.ipAddress.length, 64);
    assert.equal(calls.record[0].requestMetadata.userAgent.length, 500);
    assert.equal(calls.record[0].requestMetadata.providerSecret, undefined);
  });

  it("fails closed on malformed or unknown RPC outcomes", async () => {
    const interactionService = setupService({ recordResult: { outcome: "mystery", provider_debug: "secret" } }).service;
    const followUpService = setupService({ updateResult: { outcome: "updated" } }).service;
    const malformedListService = setupService({ listResult: { results: "not-an-array", hasMore: false } }).service;

    const interactionResponse = await interactionService.recordInteraction(
      makeRequest("/api/customer-service/subjects/order/42/interactions", {
        method: "POST",
        body: {
          channel: "call",
          direction: "outbound",
          outcome: "no_answer",
          occurredAt: "2026-09-03T09:00:00.000Z",
          idempotencyKey: "engagement-attempt-0001",
        },
      }),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );
    const followUpResponse = await followUpService.updateFollowUp(
      makeRequest("/api/customer-service/follow-ups/77", {
        method: "PUT",
        body: {
          expectedVersion: 3,
          status: "open",
          dueAt: "2026-09-04T06:00:00.000Z",
          reason: "Retry call",
          priority: "normal",
          assignedUserId: 8,
        },
      }),
      "77",
      {},
    );
    const listResponse = await malformedListService.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );

    for (const response of [interactionResponse, followUpResponse, listResponse]) {
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), {
        message: "Unable to process customer engagement",
        code: "CUSTOMER_ENGAGEMENT_ERROR",
      });
    }
  });

  it("does not leak unknown provider errors or validation details", async () => {
    const unknownService = setupService({
      listInteractions: async () => {
        throw new Error("provider host and secret details must stay private");
      },
    }).service;
    const validationService = setupService({
      updateFollowUp: async () => {
        const error = new Error("Supabase rpc/update_customer_follow_up read failed: CUSTOMER_FOLLOW_UP_REQUEST_INVALID");
        error.code = "22023";
        throw error;
      },
    }).service;

    const unknownResponse = await unknownService.listInteractions(
      makeRequest("/api/customer-service/subjects/order/42/interactions"),
      "order",
      "42",
      new URL("https://api.example.test/api/customer-service/subjects/order/42/interactions"),
      {},
    );
    const validationResponse = await validationService.updateFollowUp(
      makeRequest("/api/customer-service/follow-ups/77", {
        method: "PUT",
        body: {
          expectedVersion: 3,
          status: "open",
          dueAt: "2026-09-04T06:00:00.000Z",
          reason: "Retry call",
          priority: "normal",
          assignedUserId: 8,
        },
      }),
      "77",
      {},
    );

    assert.equal(unknownResponse.status, 500);
    assert.deepEqual(await unknownResponse.json(), {
      message: "Unable to process customer engagement",
      code: "CUSTOMER_ENGAGEMENT_ERROR",
    });
    assert.equal(validationResponse.status, 400);
    assert.deepEqual(await validationResponse.json(), {
      message: "Customer engagement request is invalid",
      code: "CUSTOMER_FOLLOW_UP_REQUEST_INVALID",
    });
  });

  it("maps a malformed successful adapter body to a safe 500", async () => {
    const { service } = setupService({
      listInteractions: async () => {
        const error = new Error("provider response contained a private malformed payload");
        error.code = "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID";
        throw error;
      },
    });

    const response = await listRequest(service);

    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), {
      message: "Unable to process customer engagement",
      code: "CUSTOMER_ENGAGEMENT_ERROR",
    });
  });

  it("does not misclassify generic 40001 or near-match provider errors", async () => {
    const genericSerializationService = setupService({
      updateFollowUp: async () => {
        const error = new Error("could not serialize access due to concurrent update: private provider detail");
        error.code = "40001";
        throw error;
      },
    }).service;
    const nearMatchService = setupService({
      recordInteraction: async () => {
        const error = new Error("Supabase RPC failed: INTERACTION_IDEMPOTENCY_CONFLICT_DETAIL");
        error.code = "P0001";
        throw error;
      },
    }).service;
    const wrongOperationService = setupService({
      listInteractions: async () => {
        const error = new Error("INTERACTION_IDEMPOTENCY_CONFLICT");
        error.code = "P0001";
        throw error;
      },
    }).service;

    for (const response of [
      await followUpRequest(genericSerializationService),
      await recordRequest(nearMatchService),
      await listRequest(wrongOperationService),
    ]) {
      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), {
        message: "Unable to process customer engagement",
        code: "CUSTOMER_ENGAGEMENT_ERROR",
      });
    }
  });
});
