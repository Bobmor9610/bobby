import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Supabase adapter", () => {
  it("moves a manual assignment only when the previous team still owns the order", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 9 }]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (init.method === "PATCH") {
        return new Response(JSON.stringify([{ id: 41, technician_id: 9, status: "scheduled" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      return new Response(JSON.stringify([{ id: 41, technician_id: 7, status: "scheduled", audit_log_json: [] }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const updated = await adapter.operations.assignOrder(41, 9, { role: "operations_manager" });

    const patchRequest = requests.find(({ init }) => init.method === "PATCH");
    assert.equal(patchRequest.url.searchParams.get("technician_id"), "eq.7");
    assert.equal(patchRequest.init.headers.Prefer, "return=representation");
    const patch = JSON.parse(patchRequest.init.body);
    assert.equal(patch.technician_id, 9);
    assert.deepEqual(patch.audit_log_json[0], {
      type: "assignment",
      actor: "operations_manager",
      source: "manual",
      previousTechnicianId: 7,
      technicianId: 9,
      createdAt: patch.audit_log_json[0].createdAt,
    });
    assert.equal(updated.technician_id, 9);
    assert.deepEqual(updated.assignmentChange, { changed: true, previousTechnicianId: 7 });
  });

  it("rejects a manual assignment when another manager changed it first", async () => {
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 9 }]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (init.method === "PATCH") {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      return new Response(JSON.stringify([{ id: 41, technician_id: 7, status: "scheduled", audit_log_json: [] }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await assert.rejects(
      adapter.operations.assignOrder(41, 9, { role: "operations_manager" }),
      (error) => error?.status === 409 && error?.code === "ORDER_ASSIGNMENT_CONFLICT"
    );
  });

  it("does not move a terminal order to another team", async () => {
    let requestCount = 0;
    globalThis.fetch = async () => {
      requestCount += 1;
      return new Response(JSON.stringify([{ id: 41, technician_id: 7, status: "completed", audit_log_json: [] }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await assert.rejects(
      adapter.operations.assignOrder(41, 9, { role: "operations_manager" }),
      (error) => error?.status === 409 && error?.code === "ORDER_ASSIGNMENT_TERMINAL"
    );
    assert.equal(requestCount, 1);
  });

  it("records an order export through one atomic RPC request", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify([{ export_count: 1, last_export_tab_position: 4 }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.operations.recordServiceOrderExport({
      orderId: 17,
      actorUserId: 8,
      actorName: "Technician",
      actorRole: "technician",
      format: "pdf",
      tabKey: "today",
      tabPosition: 4,
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/record_service_order_export");
    assert.equal(requests[0].init.method, "POST");
    assert.deepEqual(JSON.parse(requests[0].init.body), {
      p_order_id: 17,
      p_actor_user_id: 8,
      p_actor_name: "Technician",
      p_actor_role: "technician",
      p_format: "pdf",
      p_tab_key: "today",
      p_tab_position: 4,
    });
    assert.equal(result.export_count, 1);
  });

  it("calls the bounded operations analytics RPC with normalized arguments", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      requests.push({ url: new URL(String(input)), init });
      return new Response(JSON.stringify({
        totals: { orders: 3, devices: 5, completed: 1, canceled: 0, unassigned: 2, slaRisk: 1 },
        byStatus: [{ status: "pending", count: 2 }],
        byDate: [{ date: "2026-08-09", total: 3, actionable: 2, historical: 1, canceled: 0 }],
        byTechnician: [{ technicianId: 7, technicianName: "Mona", count: 1 }],
        byArea: [{ area: "Riyadh", count: 3 }],
        updatedAt: "2026-08-09T04:00:00.000Z",
      }), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const analytics = await adapter.operations.getDashboardAnalytics({
      dateFrom: "2026-08-09",
      dateTo: "2026-08-15",
      statuses: ["pending"],
      technicianId: 7,
      unassigned: false,
      cityValues: [" Riyadh ", "Riyadh", "Jeddah"],
      slaRisk: true,
    });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/operations_dashboard_analytics");
    assert.equal(requests[0].init.method, "POST");
    assert.deepEqual(JSON.parse(requests[0].init.body), {
      p_date_from: "2026-08-09",
      p_date_to: "2026-08-15",
      p_statuses: ["pending"],
      p_technician_id: 7,
      p_unassigned: false,
      p_city_values: ["Riyadh", "Jeddah"],
      p_sla_risk: true,
    });
    assert.equal(analytics.totals.devices, 5);
    assert.deepEqual(analytics.byTechnician, [{ technicianId: 7, technicianName: "Mona", count: 1 }]);
  });

  it("normalizes an empty analytics RPC response into the stable aggregate shape", async () => {
    globalThis.fetch = async () => new Response("null", {
      status: 200,
      headers: { "content-type": "application/json" },
    });
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const analytics = await adapter.operations.getDashboardAnalytics({
      dateFrom: "2026-08-09",
      dateTo: "2026-08-09",
    });

    assert.deepEqual(analytics, {
      totals: { orders: 0, devices: 0, completed: 0, canceled: 0, unassigned: 0, slaRisk: 0 },
      byStatus: [],
      byDate: [],
      byTechnician: [],
      byArea: [],
      updatedAt: null,
    });
  });

  it("fails closed with a migration-specific code when the analytics RPC is missing", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({
      code: "PGRST202",
      message: "Could not find the function public.operations_dashboard_analytics in the schema cache",
    }), { status: 404, headers: { "content-type": "application/json" } });
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await assert.rejects(
      adapter.operations.getDashboardAnalytics({ dateFrom: "2026-08-10", dateTo: "2026-08-11" }),
      (error) => error?.status === 503
        && error?.code === "SUPABASE_OPERATIONS_ANALYTICS_RPC_MISSING"
        && /20260809040920_operations_dashboard_analytics\.sql/.test(error.message)
    );
  });

  it("calls every assignment transaction RPC with its exact PostgREST contract", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      const responses = {
        apply_auto_assignment_batch: {
          assignments: [{ orderId: 7, notificationId: 70, outboxId: 700 }],
          reviews: [],
          skipped: [],
        },
        apply_auto_unassignment_batch: { unassignments: [{ orderId: 8 }], skipped: [] },
        list_pending_assignment_push_outbox: [{ outboxId: 700 }],
        record_assignment_push_enqueued: { recordedCount: 1 },
        claim_assignment_push_outbox: { claimed: true, outboxId: 700, leaseToken: "lease-1" },
        finish_assignment_push_outbox: {
          outboxId: 700,
          status: "pending",
          attemptCount: 2,
          availableAt: "2026-08-09T12:00:00.000Z",
        },
      };
      const name = url.pathname.split("/").at(-1);
      return new Response(JSON.stringify(responses[name]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const payload = {
      assignments: [{ orderId: 7, technicianId: 3 }],
      reviews: [{ orderId: 8 }],
      actor: { name: "VPS", role: "system" },
      requestContext: { ipAddress: "127.0.0.1" },
    };

    const assignment = await adapter.operations.applyAutoAssignmentBatch(payload);
    const unassignment = await adapter.operations.applyAutoUnassignmentBatch({
      unassignments: [{ orderId: 8, expectedTechnicianId: 4 }],
      actor: payload.actor,
      requestContext: payload.requestContext,
    });
    const pending = await adapter.operations.listPendingAssignmentPushOutbox({ limit: 501 });
    const recorded = await adapter.operations.recordAssignmentPushEnqueued({ outboxIds: [700] });
    const claimed = await adapter.operations.claimAssignmentPushOutbox({
      outboxId: 700,
      leaseToken: "lease-1",
      leaseSeconds: 120,
    });
    const finished = await adapter.operations.finishAssignmentPushOutbox({
      outboxId: 700,
      leaseToken: "lease-1",
      outcome: "retry",
      deliverySummary: { retryableFailureCount: 1 },
      error: "temporary",
      retryDelaySeconds: 60,
    });

    assert.deepEqual(requests.map(({ url, init }) => [
      url.pathname,
      init.method,
      JSON.parse(init.body),
    ]), [
      ["/rest/v1/rpc/apply_auto_assignment_batch", "POST", {
        p_assignments: payload.assignments,
        p_reviews: payload.reviews,
        p_actor: payload.actor,
        p_request_context: payload.requestContext,
      }],
      ["/rest/v1/rpc/apply_auto_unassignment_batch", "POST", {
        p_unassignments: [{ orderId: 8, expectedTechnicianId: 4 }],
        p_actor: payload.actor,
        p_request_context: payload.requestContext,
      }],
      ["/rest/v1/rpc/list_pending_assignment_push_outbox", "POST", { p_limit: 501 }],
      ["/rest/v1/rpc/record_assignment_push_enqueued", "POST", { p_outbox_ids: [700] }],
      ["/rest/v1/rpc/claim_assignment_push_outbox", "POST", {
        p_outbox_id: 700,
        p_lease_token: "lease-1",
        p_lease_seconds: 120,
      }],
      ["/rest/v1/rpc/finish_assignment_push_outbox", "POST", {
        p_outbox_id: 700,
        p_lease_token: "lease-1",
        p_outcome: "retry",
        p_delivery_summary: { retryableFailureCount: 1 },
        p_error: "temporary",
        p_retry_delay_seconds: 60,
      }],
    ]);
    assert.equal(assignment.assignments[0].outboxId, 700);
    assert.deepEqual(unassignment.unassignments, [{ orderId: 8 }]);
    assert.deepEqual(pending, [{ outboxId: 700 }]);
    assert.equal(recorded.recordedCount, 1);
    assert.equal(claimed.outboxId, 700);
    assert.deepEqual(finished, {
      outboxId: 700,
      status: "pending",
      attemptCount: 2,
      availableAt: "2026-08-09T12:00:00.000Z",
    });
  });

  it("fails closed when an assignment transaction RPC is absent", async () => {
    globalThis.fetch = async () => new Response(JSON.stringify({
      code: "PGRST202",
      message: "Could not find the function public.apply_auto_unassignment_batch in the schema cache",
    }), {
      status: 404,
      headers: { "content-type": "application/json" },
    });
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await assert.rejects(
      adapter.operations.applyAutoUnassignmentBatch({ unassignments: [{ orderId: 8 }] }),
      (error) => error?.code === "ASSIGNMENT_TRANSACTION_RPC_REQUIRED"
        && /apply_auto_unassignment_batch/.test(error.message)
    );
  });

  it("marks only a role-visible notification as read", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      if (init.method === "PATCH") {
        return new Response(null, { status: 204 });
      }
      return new Response(JSON.stringify([{ id: 15, target_role: "technician" }]), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.notifications.markReadForUser({
      notificationId: 15,
      userId: 77,
      role: "technician",
    });

    assert.equal(result.changed, true);
    assert.equal(requests.length, 2);
    assert.equal(requests[1].init.method, "PATCH");
    assert.equal(requests[1].url.searchParams.get("id"), "eq.15");
    assert.equal(requests[1].url.searchParams.get("user_id"), "eq.77");
  });

  it("upserts assignment settings through PostgREST", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify([{ id: 1 }]), {
        status: 201,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await adapter.settings.upsertAssignmentSettingsRow({ settingsJson: JSON.stringify({ enabled: true }) });

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/assignment_settings");
    assert.equal(requests[0].url.searchParams.get("on_conflict"), "id");
    assert.equal(requests[0].init.method, "POST");
    assert.equal(requests[0].init.headers.Prefer, "resolution=merge-duplicates,return=representation");
    assert.equal(JSON.parse(requests[0].init.body).id, 1);
  });

  it("pushes dated API reads to Supabase instead of loading all orders", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });

      if (url.pathname.endsWith("/service_orders")) {
        if (url.searchParams.get("select") === "id") {
          assert.equal(url.searchParams.get("limit"), "1");
          assert.equal(init.headers?.Prefer, "count=exact");
          return new Response(JSON.stringify([{ id: 7 }]), {
            status: 200,
            headers: { "content-type": "application/json", "content-range": "0-0/1" },
          });
        }
        assert.equal(url.searchParams.get("limit"), "201");
        assert.equal(url.searchParams.get("offset"), "0");
        const booleanFilters = `${url.searchParams.get("or") || ""} ${url.searchParams.get("and") || ""}`;
        assert.match(booleanFilters, /scheduled_date\.gte\.2026-07-11/);
        assert.match(booleanFilters, /city\.ilike\."Riyadh"/);
        assert.equal(init.headers?.Prefer, undefined);
        if (url.searchParams.get("scheduled_date") === "is.null") {
          return new Response(JSON.stringify([]), {
            status: 200,
            headers: { "content-type": "application/json" },
          });
        }
        return new Response(
          JSON.stringify([
            {
              id: 7,
              request_number: "SO-7",
              customer_name: "Customer",
              status: "scheduled",
              city: "الرياض",
              scheduled_date: "2026-07-11",
              preferred_date: "2026-07-11",
              notes: "Zamil status: Shipped",
              technician_id: 3,
            },
          ]),
          {
            status: 200,
            headers: { "content-type": "application/json" },
          }
        );
      }

      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 3, name: "Tech", user_id: 30 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.operations.listServiceOrderRowsForApi({
      useEffectiveTaskDatePagination: true,
      filters: {
        dateFrom: "2026-07-11",
        dateTo: "2026-07-11",
        status: "pending,scheduled",
        city: "riyadh",
      },
      sort: { by: "scheduledDate", direction: "asc" },
      pagination: { pageSize: 200, offset: 0 },
      includeTotal: true,
      user: { role: "operations_manager" },
    });

    assert.equal(requests.filter((request) => request.url.pathname.endsWith("/service_orders")).length, 4);
    assert.equal(result.total, 1);
    assert.equal(result.hasMore, false);
    assert.equal(result.results[0].id, 7);
    assert.equal(result.results[0].technician_name, "Tech");
  });

  it("continues tied ascending rows with a same-direction PostgREST cursor", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/service_orders")) {
        assert.equal(url.searchParams.get("order"), "customer_name.asc,id.asc");
        assert.equal(url.searchParams.get("offset"), "0");
        assert.equal(
          url.searchParams.get("or"),
          '(customer_name.gt."Alya",and(customer_name.eq."Alya",id.gt.42))'
        );
        return new Response(
          JSON.stringify([
            { id: 43, customer_name: "Alya", status: "pending" },
            { id: 44, customer_name: "Alya", status: "pending" },
            { id: 45, customer_name: "Alya", status: "pending" },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: { status: "pending" },
      sort: { by: "customerName", direction: "asc" },
      cursor: { sortBy: "customerName", direction: "asc", value: "Alya", id: 42 },
      pagination: { pageSize: 2, offset: 80 },
      includeTotal: false,
      user: { role: "operations_manager" },
    });

    assert.deepEqual(page.results.map((row) => row.id), [43, 44]);
    assert.equal(page.hasMore, true);
    assert.equal(requests.filter((url) => url.pathname.endsWith("/service_orders")).length, 1);
  });

  it("traverses bounded effective-date branches without skipping tied or fallback rows", async () => {
    const sourceRows = [
      { id: 1, scheduled_date: "2026-08-09", preferred_date: null, created_at: "2026-08-01T08:00:00.000Z" },
      { id: 2, scheduled_date: "2026-08-09", preferred_date: null, created_at: "2026-08-01T09:00:00.000Z" },
      { id: 3, scheduled_date: null, preferred_date: "2026-08-09", created_at: "2026-08-02T08:00:00.000Z" },
      { id: 4, scheduled_date: null, preferred_date: "2026-08-10", created_at: "2026-08-02T09:00:00.000Z" },
      { id: 5, scheduled_date: null, preferred_date: null, created_at: "2026-08-11T05:00:00.000Z" },
      { id: 6, scheduled_date: null, preferred_date: null, created_at: "2026-08-11T05:00:00.000Z" },
    ].map((row) => ({ ...row, request_number: `SO-${row.id}`, customer_name: `Customer ${row.id}`, status: "pending" }));
    const serviceOrderRequests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (!url.pathname.endsWith("/service_orders")) {
        throw new Error(`Unexpected Supabase request: ${url.pathname}`);
      }

      serviceOrderRequests.push(url);
      const order = url.searchParams.get("order") || "";
      const field = order.split(".")[0];
      assert.match(field, /^(scheduled_date|preferred_date|created_at)$/);
      assert.equal(url.searchParams.get("limit"), "3");
      let rows = sourceRows.filter((row) => {
        if (field === "scheduled_date") return Boolean(row.scheduled_date);
        if (field === "preferred_date") return !row.scheduled_date && Boolean(row.preferred_date);
        return !row.scheduled_date && !row.preferred_date;
      });

      const cursorExpression = url.searchParams.get("or") || "";
      const tuple = cursorExpression.match(new RegExp(`${field}\\.gt\\.\\"([^\\"]+)\\".*id\\.gt\\.(\\d+)`));
      if (tuple) {
        const [, value, id] = tuple;
        rows = rows.filter((row) => {
          const fieldValue = String(row[field]);
          return fieldValue > value || (fieldValue === value && row.id > Number(id));
        });
      }
      rows.sort((left, right) => String(left[field]).localeCompare(String(right[field])) || left.id - right.id);
      return new Response(JSON.stringify(rows.slice(0, 3)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const seenIds = [];
    let cursor = null;

    for (;;) {
      const page = await adapter.operations.listServiceOrderRowsForApi({
        useEffectiveTaskDatePagination: true,
        filters: {},
        sort: { by: "scheduledDate", direction: "asc" },
        cursor,
        pagination: { pageSize: 2, offset: 0 },
        includeTotal: false,
        user: { role: "operations_manager" },
      });
      seenIds.push(...page.results.map((row) => row.id));
      if (!page.hasMore) break;
      const last = page.results.at(-1);
      cursor = {
        sortBy: "scheduledDate",
        direction: "asc",
        value: last.operations_cursor_value,
        id: last.id,
      };
    }

    assert.deepEqual(seenIds, [1, 2, 3, 4, 5, 6]);
    assert.equal(new Set(seenIds).size, sourceRows.length);
    assert.equal(serviceOrderRequests.length, 9);
  });

  it("keeps effective-date branch reads at pageSize plus one regardless of a numeric offset", async () => {
    const sourceRows = [
      { id: 1, scheduled_date: "2026-08-09", preferred_date: null, created_at: "2026-08-01T08:00:00.000Z" },
      { id: 2, scheduled_date: "2026-08-09", preferred_date: null, created_at: "2026-08-01T09:00:00.000Z" },
      { id: 3, scheduled_date: null, preferred_date: "2026-08-09", created_at: "2026-08-02T08:00:00.000Z" },
      { id: 4, scheduled_date: null, preferred_date: "2026-08-10", created_at: "2026-08-02T09:00:00.000Z" },
      { id: 5, scheduled_date: null, preferred_date: null, created_at: "2026-08-11T05:00:00.000Z" },
      { id: 6, scheduled_date: null, preferred_date: null, created_at: "2026-08-11T05:00:00.000Z" },
    ].map((row) => ({ ...row, request_number: `SO-${row.id}`, customer_name: `Customer ${row.id}`, status: "pending" }));
    const serviceOrderRequests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (!url.pathname.endsWith("/service_orders")) {
        throw new Error(`Unexpected Supabase request: ${url.pathname}`);
      }

      serviceOrderRequests.push({ url, init });
      if (url.searchParams.get("select") === "id") {
        return new Response(JSON.stringify([{ id: 1 }]), {
          status: 200,
          headers: { "content-type": "application/json", "content-range": "0-0/6" },
        });
      }

      const order = url.searchParams.get("order") || "";
      const [field, direction] = order.split(",")[0].split(".");
      assert.match(field, /^(scheduled_date|preferred_date|created_at)$/);
      const idDirection = order.split(",")[1]?.split(".")[1];
      assert.equal(idDirection, direction);
      let rows = sourceRows.filter((row) => {
        if (field === "scheduled_date") return Boolean(row.scheduled_date);
        if (field === "preferred_date") return !row.scheduled_date && Boolean(row.preferred_date);
        return !row.scheduled_date && !row.preferred_date;
      });
      const multiplier = direction === "asc" ? 1 : -1;
      rows.sort(
        (left, right) =>
          (String(left[field]).localeCompare(String(right[field])) || left.id - right.id) * multiplier
      );
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || rows.length);
      return new Response(JSON.stringify(rows.slice(offset, offset + limit)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    for (const [direction, expectedIds] of [
      ["asc", [1, 2]],
      ["desc", [6, 5]],
    ]) {
      const requestStart = serviceOrderRequests.length;
      const page = await adapter.operations.listServiceOrderRowsForApi({
        useEffectiveTaskDatePagination: true,
        filters: {},
        sort: { by: "scheduledDate", direction },
        cursor: null,
        pagination: { page: 2, pageSize: 2, offset: 2 },
        includeTotal: true,
        user: { role: "operations_manager" },
      });

      assert.deepEqual(page.results.map((row) => row.id), expectedIds);
      assert.equal(page.total, 6);
      assert.equal(page.hasMore, true);
      const rowRequests = serviceOrderRequests
        .slice(requestStart)
        .filter(({ url }) => url.searchParams.get("select") !== "id");
      assert.equal(rowRequests.length, 3);
      assert.deepEqual(rowRequests.map(({ url }) => url.searchParams.get("offset")), ["0", "0", "0"]);
      assert.deepEqual(rowRequests.map(({ url }) => url.searchParams.get("limit")), ["3", "3", "3"]);
    }
  });

  it("preserves the generic scheduled-date offset for technician page two", async () => {
    const sourceRows = [1, 2, 3, 4, 5].map((id) => ({
      id,
      request_number: `SO-${id}`,
      customer_name: `Customer ${id}`,
      status: "pending",
      scheduled_date: `2026-08-${String(8 + id).padStart(2, "0")}`,
      technician_id: 9,
    }));
    const serviceOrderRequests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 9, name: "Tech", user_id: 42 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (!url.pathname.endsWith("/service_orders")) {
        throw new Error(`Unexpected Supabase request: ${url.pathname}`);
      }

      serviceOrderRequests.push(url);
      const rows = url.searchParams.get("scheduled_date") === "is.null" ? [] : sourceRows;
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || rows.length);
      return new Response(JSON.stringify(rows.slice(offset, offset + limit)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: { technicianIds: [9] },
      sort: { by: "scheduledDate", direction: "asc" },
      pagination: { page: 2, pageSize: 2, offset: 2 },
      includeTotal: false,
      user: { role: "technician", technicianIds: [9] },
    });

    assert.deepEqual(page.results.map((row) => row.id), [3, 4]);
    assert.equal(page.hasMore, true);
    assert.equal(serviceOrderRequests.length, 1);
    assert.equal(serviceOrderRequests[0].searchParams.get("technician_id"), "in.(9)");
    assert.equal(serviceOrderRequests[0].searchParams.get("order"), "scheduled_date.asc,id.asc");
    assert.equal(serviceOrderRequests[0].searchParams.get("offset"), "2");
    assert.equal(serviceOrderRequests[0].searchParams.get("limit"), "3");
  });

  it("advances generic scheduled-date offsets across end-of-day snapshot batches", async () => {
    const sourceRows = [1, 2, 3, 4, 5].map((id) => ({
      id,
      request_number: `SO-${id}`,
      customer_name: `Customer ${id}`,
      status: "pending",
      scheduled_date: `2026-08-${String(8 + id).padStart(2, "0")}`,
    }));
    const serviceOrderRequests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (!url.pathname.endsWith("/service_orders")) {
        throw new Error(`Unexpected Supabase request: ${url.pathname}`);
      }

      serviceOrderRequests.push(url);
      const rows = url.searchParams.get("scheduled_date") === "is.null" ? [] : sourceRows;
      const offset = Number(url.searchParams.get("offset") || 0);
      const limit = Number(url.searchParams.get("limit") || rows.length);
      return new Response(JSON.stringify(rows.slice(offset, offset + limit)), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const seenIds = [];

    for (const offset of [0, 2]) {
      const page = await adapter.operations.listServiceOrderRowsForApi({
        filters: {},
        sort: { by: "scheduledDate", direction: "asc" },
        pagination: { pageSize: 2, offset },
        includeTotal: false,
      });
      seenIds.push(...page.results.map((row) => row.id));
    }

    assert.deepEqual(seenIds, [1, 2, 3, 4]);
    assert.equal(new Set(seenIds).size, 4);
    assert.deepEqual(serviceOrderRequests.map((url) => url.searchParams.get("offset")), ["0", "2"]);
    assert.deepEqual(serviceOrderRequests.map((url) => url.searchParams.get("limit")), ["3", "3"]);
  });

  it("keeps the exact filtered total independent from a later-page cursor", async () => {
    const serviceOrderRequests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (!url.pathname.endsWith("/service_orders")) {
        throw new Error(`Unexpected Supabase request: ${url.pathname}`);
      }
      serviceOrderRequests.push({ url, init });
      if (url.searchParams.get("select") === "id") {
        assert.equal(url.searchParams.has("or"), false);
        assert.equal(init.headers?.Prefer, "count=exact");
        return new Response(JSON.stringify([{ id: 1 }]), {
          status: 200,
          headers: { "content-type": "application/json", "content-range": "0-0/7" },
        });
      }
      assert.match(url.searchParams.get("or") || "", /customer_name\.gt/);
      assert.equal(init.headers?.Prefer, undefined);
      return new Response(JSON.stringify([{ id: 7, customer_name: "Zara", status: "pending" }]), {
        status: 200,
        headers: { "content-type": "application/json", "content-range": "0-0/1" },
      });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: { status: "pending" },
      sort: { by: "customerName", direction: "asc" },
      cursor: { sortBy: "customerName", direction: "asc", value: "Yara", id: 6 },
      pagination: { pageSize: 2, offset: 0 },
      includeTotal: true,
      user: { role: "operations_manager" },
    });

    assert.equal(page.total, 7);
    assert.equal(page.hasMore, false);
    assert.equal(serviceOrderRequests.length, 2);
  });

  it("keeps cursor order stable in the in-memory compatibility fallback", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));

      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify({ message: "relation service_orders does not exist" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/orders")) {
        return new Response(
          JSON.stringify([
            { id: 1, customer_name: "Alya", order_number: "SO-1", order_status: { code: "pending" } },
            { id: 2, customer_name: "Alya", order_number: "SO-2", order_status: { code: "pending" } },
            { id: 3, customer_name: "Alya", order_number: "SO-3", order_status: { code: "pending" } },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: {},
      sort: { by: "customerName", direction: "asc" },
      cursor: { sortBy: "customerName", direction: "asc", value: "Alya", id: 1 },
      pagination: { pageSize: 1, offset: 40 },
      includeTotal: false,
      user: { role: "operations_manager" },
    });

    assert.deepEqual(page.results.map((row) => row.id), [2]);
    assert.equal(page.hasMore, true);
  });

  it("restricts PostgREST search to approved reference phone and customer fields", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        const search = url.searchParams.get("or") || "";
        assert.match(search, /request_number\.ilike/);
        assert.match(search, /external_order_id\.ilike/);
        assert.match(search, /external_work_order_id\.ilike/);
        assert.match(search, /phone\.ilike/);
        assert.match(search, /secondary_phone\.ilike/);
        assert.match(search, /whatsapp_phone\.ilike/);
        assert.match(search, /customer_name\.ilike/);
        assert.doesNotMatch(search, /notes\.ilike/);
        assert.doesNotMatch(search, /city\.ilike/);
        assert.doesNotMatch(search, /\.ilike\.\*/);
        assert.match(search, /request_number\.ilike\."Alya,  v2\*"/);
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await adapter.operations.listServiceOrderRowsForApi({
      filters: { search: "Alya,  v2" },
      sort: { by: "id", direction: "desc" },
      pagination: { pageSize: 40, offset: 0 },
      includeTotal: false,
      user: { role: "operations_manager" },
    });
  });

  it("preserves region, unassigned, date, search, SLA, and cursor filters together", async () => {
    const serviceOrderRequests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (!url.pathname.endsWith("/service_orders")) {
        throw new Error(`Unexpected Supabase request: ${url.pathname}`);
      }
      serviceOrderRequests.push(url);
      return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: {
        city: "east",
        cityValues: ["Dammam", "الدمام", "Khobar", "الخبر"],
        technicianId: "unassigned",
        dateFrom: "2026-08-09",
        dateTo: "2026-08-10",
        search: "SO-42",
        slaRisk: true,
      },
      sort: { by: "customerName", direction: "asc" },
      cursor: { sortBy: "customerName", direction: "asc", value: "Mona", id: 9 },
      pagination: { pageSize: 40, offset: 0 },
      includeTotal: false,
      user: { role: "operations_manager" },
    });

    assert.equal(page.total, null);
    assert.equal(serviceOrderRequests.length, 1);
    const url = serviceOrderRequests[0];
    assert.equal(url.searchParams.get("technician_id"), "is.null");
    const booleanFilters = `${url.searchParams.get("or") || ""} ${url.searchParams.get("and") || ""}`;
    assert.equal(url.searchParams.get("city"), null);
    assert.match(booleanFilters, /city\.ilike\."Dammam"/);
    assert.match(booleanFilters, /city\.ilike\."Khobar"/);
    assert.match(booleanFilters, /request_number\.ilike\."SO-42\*"/);
    assert.match(booleanFilters, /scheduled_date\.gte\.2026-08-09/);
    assert.match(booleanFilters, /status\.in\.\(delayed,suspended\)/);
    assert.match(booleanFilters, /customer_name\.gt/);
  });

  it("matches Buraydah city aliases without case-sensitive data loss", async () => {
    const serviceOrderRequests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        serviceOrderRequests.push(url);
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await adapter.operations.listServiceOrderRowsForApi({
      filters: { city: "buraidah", cityValues: ["بريدة", "Buraydah", "buraydah"] },
      sort: { by: "scheduledDate", direction: "asc" },
      pagination: { pageSize: 40, offset: 0 },
      includeTotal: false,
      user: { role: "operations_manager" },
    });

    assert.equal(serviceOrderRequests.length, 1);
    const booleanFilters = `${serviceOrderRequests[0].searchParams.get("or") || ""} ${serviceOrderRequests[0].searchParams.get("and") || ""}`;
    assert.match(booleanFilters, /city\.ilike\."Buraydah"/);
    assert.match(booleanFilters, /city\.ilike\."buraydah"/);
    assert.doesNotMatch(booleanFilters, /technician_id/);
  });

  it("applies the bounded filters in the compatibility fallback", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify({ message: "relation service_orders does not exist" }), {
          status: 404,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/orders")) {
        return new Response(JSON.stringify([
          { id: 1, order_number: "SO,42-ONE", customer_name: "Mona", customer_phone: "0500000000", city: "Dammam", notes: "", order_status: { code: "pending" } },
          { id: 2, order_number: "X-SO,42", customer_name: "Alya", customer_phone: "0511111111", city: "Dammam", notes: "", order_status: { code: "pending" } },
          { id: 3, order_number: "SO,42-TWO", customer_name: "Sara", customer_phone: "0522222222", city: "Khobar", notes: "Completed exceed SLA:   yes", order_status: { code: "pending" } },
        ]), { status: 200, headers: { "content-type": "application/json" } });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), { status: 200, headers: { "content-type": "application/json" } });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };
    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: {
        cityValues: ["Dammam", "Khobar"],
        technicianId: "unassigned",
        search: "SO,42",
        slaRisk: true,
      },
      sort: { by: "id", direction: "asc" },
      pagination: { pageSize: 40, offset: 0 },
      includeTotal: false,
      user: { role: "operations_manager" },
    });

    assert.deepEqual(page.results.map((row) => row.id), [3]);
    assert.equal(page.total, null);
  });

  it("pushes technician work queues to Supabase before pagination", async () => {
    const serviceOrderRequests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        serviceOrderRequests.push(url);
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    await adapter.operations.listServiceOrderRowsForApi({
      filters: {
        operationalDate: "2026-08-04",
        status: "scheduled,in_transit,suspended,rescheduled,return_request",
        technicianIds: [7, 8],
        workQueue: "follow-up",
      },
      pagination: { pageSize: 100, offset: 0 },
      includeTotal: false,
      user: { role: "technician", technicianIds: [7, 8] },
    });

    assert.equal(serviceOrderRequests.length, 1);
    assert.equal(serviceOrderRequests[0].searchParams.get("limit"), "101");
    const booleanFilters = `${serviceOrderRequests[0].searchParams.get("or") || ""} ${serviceOrderRequests[0].searchParams.get("and") || ""}`;
    assert.match(booleanFilters, /return_phase\.eq\.open/);
    assert.match(booleanFilters, /scheduled_date\.lt\.2026-08-04/);
    assert.equal(serviceOrderRequests[0].searchParams.get("technician_id"), "in.(7,8)");
  });

  it("narrows imported exception candidates to the technician codes before the safety limit", async () => {
    const serviceOrderRequests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        serviceOrderRequests.push(url);
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });
    const technicianCodes = Array.from({ length: 51 }, (_value, index) => `T${index + 1}`);
    await adapter.operations.listTechnicianImportedExceptionCandidateRows([
      ...technicianCodes,
      "invalid value!",
    ]);

    assert.equal(serviceOrderRequests.length, 2);
    assert.ok(serviceOrderRequests.every((request) => request.searchParams.get("limit") === "1000"));
    const combinedFilter = serviceOrderRequests.map((request) => request.searchParams.get("and") || "").join("\n");
    assert.match(combinedFilter, /Tech ID: T1/);
    assert.match(combinedFilter, /Tech ID: T51/);
    assert.doesNotMatch(combinedFilter, /invalid value/);
  });

  it("rejects imported exception overflow using the exact PostgREST count", async () => {
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      if (url.pathname.endsWith("/service_orders")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: {
            "content-type": "application/json",
            "content-range": "0-999/1001",
          },
        });
      }
      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await assert.rejects(
      adapter.operations.listTechnicianImportedExceptionCandidateRows(["BUR-A"]),
      /exceeds the 1000-row safety limit/,
    );
  });

  it("reads dashboard summary through the summary RPC", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/rpc/operations_summary")) {
        return new Response(
          JSON.stringify([
            {
              total_orders: 3,
              pending_orders: 1,
              active_orders: 0,
              completed_orders: 1,
              in_transit_orders: 0,
              canceled_orders: 0,
              return_request_orders: 1,
              return_overdue_orders: 1,
              total_devices: 3,
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const summary = await adapter.operations.getOperationsSummaryRow();

    assert.equal(requests.length, 1);
    assert.equal(summary.total_orders, 3);
    assert.equal(summary.pending_orders, 1);
    assert.equal(summary.completed_orders, 1);
    assert.equal(summary.return_request_orders, 1);
    assert.equal(summary.return_overdue_orders, 1);
    assert.equal(summary.total_devices, 3);
  });

  it("fails safely without loading orders when the summary RPC is missing", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/rpc/operations_summary")) {
        return new Response(
          JSON.stringify({ message: "Could not find the function public.operations_summary in the schema cache" }),
          { status: 404, headers: { "content-type": "application/json" } }
        );
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    await assert.rejects(
      () => adapter.operations.getOperationsSummaryRow(),
      (error) => {
        assert.equal(error.code, "SUPABASE_OPERATIONS_SUMMARY_RPC_MISSING");
        assert.match(error.message, /20260717045500_operations_summary_rpc\.sql/);
        return true;
      }
    );
    assert.equal(requests.length, 1);
    assert.equal(requests.some((url) => url.pathname.endsWith("/service_orders")), false);
    assert.equal(requests.some((url) => url.pathname.endsWith("/orders")), false);
  });

  it("caps dashboard order reads at 500 rows without fetching another page", async () => {
    const requests = [];
    const orders = Array.from({ length: 500 }, (_, index) => ({
      id: index + 1,
      request_number: `SO-${index + 1}`,
      customer_name: "Customer",
      status: "scheduled",
      city: "Riyadh",
      technician_id: null,
    }));

    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/service_orders")) {
        assert.equal(url.searchParams.get("limit"), "500");
        assert.equal(url.searchParams.get("offset"), "0");
        assert.equal(url.searchParams.get("status"), "not.in.(completed,canceled)");
        return new Response(JSON.stringify(orders), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const result = await adapter.operations.listDashboardServiceOrderRows();

    assert.equal(result.results.length, 500);
    assert.equal(requests.filter((url) => url.pathname.endsWith("/service_orders")).length, 1);
  });

  it("reads a technician profile directly by user id", async () => {
    const requests = [];
    globalThis.fetch = async (input) => {
      const url = new URL(String(input));
      requests.push(url);

      if (url.pathname.endsWith("/technicians")) {
        assert.equal(url.searchParams.get("user_id"), "eq.42");
        assert.equal(url.searchParams.get("limit"), "1");
        return new Response(
          JSON.stringify([
            {
              id: 9,
              user_id: 42,
              name: "Technician",
              phone: "050",
              zone: "Riyadh",
              coverage_json: [],
              status: "available",
              notes: null,
              excel_technician_code: null,
              manager_technician_id: null,
              team_role: "manager",
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.pathname.endsWith("/users")) {
        assert.equal(url.searchParams.get("id"), "eq.42");
        return new Response(JSON.stringify([{ id: 42, email: "tech@example.com" }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const technician = await adapter.operations.getTechnicianRowForUser(42);

    assert.equal(requests.length, 2);
    assert.equal(technician.id, 9);
    assert.equal(technician.email, "tech@example.com");
    assert.equal(technician.notes, "");
    assert.equal(technician.excel_technician_code, "");
  });

  it("filters technician team orders without exact totals", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });

      if (url.pathname.endsWith("/service_orders")) {
        assert.equal(url.searchParams.get("technician_id"), "in.(9,10)");
        assert.equal(url.searchParams.get("status"), "in.(completed)");
        assert.equal(url.searchParams.get("limit"), "501");
        assert.equal(url.searchParams.get("offset"), "0");
        assert.equal(init.headers?.Prefer, undefined);
        return new Response(
          JSON.stringify([
            {
              id: 11,
              request_number: "SO-11",
              customer_name: "Customer",
              status: "completed",
              city: "Riyadh",
              technician_id: 9,
            },
          ]),
          { status: 200, headers: { "content-type": "application/json" } }
        );
      }

      if (url.pathname.endsWith("/technicians")) {
        return new Response(JSON.stringify([{ id: 9, name: "Tech", user_id: 42 }]), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }

      throw new Error(`Unexpected Supabase request: ${url.pathname}`);
    };

    const adapter = createSupabaseDatabaseAdapter({
      SUPABASE_URL: "https://example.supabase.co",
      SUPABASE_SECRET_KEY: "secret",
    });

    const page = await adapter.operations.listServiceOrderRowsForApi({
      filters: { technicianIds: [9, 10], status: "completed" },
      sort: { by: "id", direction: "desc" },
      pagination: { pageSize: 500, offset: 0 },
      includeTotal: false,
      user: { role: "technician", technicianIds: [9, 10] },
    });

    assert.equal(requests.filter((request) => request.url.pathname.endsWith("/service_orders")).length, 1);
    assert.equal(page.total, null);
    assert.equal(page.hasMore, false);
    assert.equal(page.results[0].id, 11);
  });
});
