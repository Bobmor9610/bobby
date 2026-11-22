// Synthetic Zamil closure simulator. It holds no provider credentials, makes no
// outbound calls and answers only for the fixed work-order identifiers below.
export const ZAMIL_SIMULATOR_OTP = "246813";
export const ZAMIL_SIMULATOR_WORK_ORDERS = Object.freeze({
  normal: "990000000001",
  canceled: "990000000002",
  lostResponse: "990000000003",
  unavailableVerify: "990000000004",
  rejectedOtp: "990000000005",
});

const SIMULATOR_AUTHORIZATION = "Bearer simulator";
const WORK_ORDER_ROUTE = /^\/installation-teams\/work-orders\/(\d+)(?:\/(change-status|verify-installation-otp))?$/;
const INITIAL_STATUS = (id) => (id === ZAMIL_SIMULATOR_WORK_ORDERS.canceled ? "cancelled" : "scheduled");
const KNOWN_IDS = new Set(Object.values(ZAMIL_SIMULATOR_WORK_ORDERS));

// Complete synthetic record (no real customer data) so Staging can exercise captured ingest,
// archive restore and reference correction as well as closure. Sales order = work order + 100.
export function syntheticWorkOrder(id, status, date) {
  const name = `Staging Synthetic ${id.slice(-3)}`;
  return {
    id,
    status,
    statusText: status,
    selectedInstallationDate: date,
    salesOrder: { id: String(BigInt(id) + 100n) },
    hasInstallation: true,
    customer: { name, phoneNumber: "0500000000" },
    shippingAddress: {
      name,
      phoneNumber: "0500000000",
      city: { name: "Riyadh" },
      district: { name: "Staging Simulator" },
      address: "Synthetic simulator record only, Riyadh",
    },
    items: [{
      quantity: 1,
      hasInstallation: true,
      installationFees: 1,
      product: { name: "Staging Split AC", category: { name: "split", type: "split" } },
    }],
  };
}

function reply(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", "x-zamil-simulator": "1" },
  });
}

export function createMemorySimulatorStore() {
  const statuses = new Map();
  const journal = [];
  return {
    async getStatus(id) {
      if (!statuses.has(id)) statuses.set(id, INITIAL_STATUS(id));
      return statuses.get(id);
    },
    async setStatus(id, status) { statuses.set(id, status); },
    async log(entry) { journal.push(entry); },
    entries: () => [...journal],
  };
}

export function createD1SimulatorStore(db, now = () => new Date().toISOString()) {
  return {
    async getStatus(id) {
      await db.prepare("INSERT OR IGNORE INTO work_orders (id, status, updated_at) VALUES (?, ?, ?)").bind(id, INITIAL_STATUS(id), now()).run();
      const row = await db.prepare("SELECT status FROM work_orders WHERE id = ?").bind(id).first();
      return row.status;
    },
    async setStatus(id, status) {
      await db.prepare("UPDATE work_orders SET status = ?, updated_at = ? WHERE id = ?").bind(status, now(), id).run();
    },
    async log({ method, action, workOrderId, outcome }) {
      await db.prepare("INSERT INTO journal (at, method, action, work_order_id, outcome) VALUES (?, ?, ?, ?, ?)")
        .bind(now(), method, action, workOrderId || "", String(outcome)).run();
    },
  };
}

export function createZamilClosureSimulator({ today, store = createMemorySimulatorStore() }) {
  async function handle(request) {
    const { pathname } = new URL(request.url);
    const route = pathname.match(WORK_ORDER_ROUTE);
    const id = route?.[1] || "";
    const action = route ? route[2] || "read" : "unknown";
    const finish = async (status, body) => {
      await store.log({ method: request.method, action, workOrderId: KNOWN_IDS.has(id) ? id : "", outcome: status });
      return reply(status, body);
    };
    const lose = async (outcome, message) => {
      await store.log({ method: request.method, action, workOrderId: id, outcome });
      throw new TypeError(message);
    };

    if (request.headers.get("authorization") !== SIMULATOR_AUTHORIZATION) return finish(401, { message: "Simulator credential required" });
    if (!route || !KNOWN_IDS.has(id)) return finish(404, { message: "Simulator route not found" });

    const record = (status) => syntheticWorkOrder(id, status, today());
    const current = await store.getStatus(id);
    if (request.method === "GET" && !route[2]) return finish(200, { workOrder: record(current) });
    if (request.method !== "POST" || !route[2]) return finish(405, { message: "Method not allowed" });

    const body = await request.json().catch(() => ({}));
    if (route[2] === "change-status") {
      if (current === "cancelled") return finish(409, { message: "Work order is cancelled" });
      if (body.status !== "installed") return finish(422, { message: "Unsupported simulator status" });
      await store.setStatus(id, "installed");
      return finish(200, { workOrder: record("installed") });
    }

    if (id === ZAMIL_SIMULATOR_WORK_ORDERS.unavailableVerify) return lose("simulated_outage", "Simulated provider outage");
    if (current !== "installed") return finish(409, { message: "Work order is not awaiting a code" });
    if (body.otp !== ZAMIL_SIMULATOR_OTP) return finish(422, { message: "Invalid or expired code" });
    await store.setStatus(id, "completed");
    if (id === ZAMIL_SIMULATOR_WORK_ORDERS.lostResponse) return lose("accepted_response_lost", "Simulated lost response");
    return finish(200, { workOrder: record("completed") });
  }
  return { handle };
}
