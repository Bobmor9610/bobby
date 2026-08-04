import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { createSupabaseDatabaseAdapter } from "../src/db/supabaseAdapter.js";

const originalFetch = globalThis.fetch;

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe("Supabase adapter", () => {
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

  it("applies an automatic assignment batch in one RPC request", async () => {
    const requests = [];
    globalThis.fetch = async (input, init = {}) => {
      const url = new URL(String(input));
      requests.push({ url, init });
      return new Response(JSON.stringify({ assignments: [{ orderId: 7 }], reviews: [], skipped: [] }), {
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

    const result = await adapter.operations.applyAutoAssignmentBatch(payload);

    assert.equal(requests.length, 1);
    assert.equal(requests[0].url.pathname, "/rest/v1/rpc/apply_auto_assignment_batch");
    assert.equal(requests[0].init.method, "POST");
    assert.deepEqual(JSON.parse(requests[0].init.body), {
      p_assignments: payload.assignments,
      p_reviews: payload.reviews,
      p_actor: payload.actor,
      p_request_context: payload.requestContext,
    });
    assert.deepEqual(result.assignments, [{ orderId: 7 }]);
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
        assert.equal(url.searchParams.get("limit"), "200");
        assert.equal(url.searchParams.get("offset"), "0");
        assert.match(url.searchParams.get("or") || "", /scheduled_date\.gte\.2026-07-11/);
        assert.equal(init.headers?.Prefer, "count=exact");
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
            headers: { "content-type": "application/json", "content-range": "0-0/1" },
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

    assert.equal(requests.filter((request) => request.url.pathname.endsWith("/service_orders")).length, 1);
    assert.equal(result.total, 1);
    assert.equal(result.hasMore, false);
    assert.equal(result.results[0].id, 7);
    assert.equal(result.results[0].technician_name, "Tech");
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
    assert.match(serviceOrderRequests[0].searchParams.get("or") || "", /return_phase\.eq\.open/);
    assert.match(serviceOrderRequests[0].searchParams.get("or") || "", /scheduled_date\.lt\.2026-08-04/);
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
