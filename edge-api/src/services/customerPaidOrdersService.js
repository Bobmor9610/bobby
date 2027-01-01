// Customer-paid installation orders (design 2027-01-01): the HTTP side of the cpo_* database functions in
// supabase/migrations/20270102101000_customer_paid_orders_commands.sql. This service checks the flag, the
// role and the shape of the request; the database holds every rule and re-checks the actor.
//
// Routes answer 404 CPO_DISABLED unless CUSTOMER_PAID_ORDERS_HTTP_ENABLED=true, except the status route.

import { AwV2Error, commandFingerprint, idempotencyKey, readBoundedJson, workerRequestId } from "./awV2Common.js";
import {
  CPO_ERRORS,
  CustomerPaidError,
  isDeliveryOnlyOrder,
  normalizeCancel,
  normalizeConfirmPrice,
  normalizeCreate,
  normalizeSubmit,
} from "./customerPaidOrdersInput.js";

export const CUSTOMER_PAID_ROLES = Object.freeze({
  write: Object.freeze(["customer_service", "operations_manager", "admin"]),
  // The accountant prices these orders, so also reads them.
  read: Object.freeze(["customer_service", "operations_manager", "admin", "accountant"]),
});

const BUSY_SQLSTATES = new Set(["55P03", "40P01", "40001"]);
// The shared body and header readers refuse with their own codes.
const READER_CODES = Object.freeze({
  AW_CONTENT_TYPE_REQUIRED: "CPO_CONTENT_TYPE_REQUIRED",
  AW_PAYLOAD_TOO_LARGE: "CPO_PAYLOAD_TOO_LARGE",
  AW_PAYLOAD_INVALID: "CPO_PAYLOAD_INVALID",
  AW_IDEMPOTENCY_INVALID: "AW_IDEMPOTENCY_INVALID",
});

function pathId(value) {
  const id = Number(value);
  if (!Number.isSafeInteger(id) || id <= 0) throw new CustomerPaidError("CPO_ORDER_NOT_FOUND");
  return id;
}

export function createCustomerPaidOrdersService({ getDatabase, requireRoles, json, mapOrder }) {
  function reply(code, request, env, status = CPO_ERRORS[code].status) {
    return json({ code, message: CPO_ERRORS[code].message }, status, request, env);
  }

  function failure(error, request, env) {
    if (error instanceof CustomerPaidError) return reply(error.code, request, env);
    if (error instanceof AwV2Error && READER_CODES[error.code]) return reply(READER_CODES[error.code], request, env);
    const sqlstate = String(error?.code || "");
    if (BUSY_SQLSTATES.has(sqlstate)) return reply("CPO_BUSY", request, env);
    // Only trust a code in the message when the database raised it deliberately.
    if (sqlstate === "P0001" || sqlstate === "PT409") {
      const code = String(error?.message || "").match(/\b(?:CPO|AW)_[A-Z0-9_]+\b/)?.[0];
      // The database refuses an ineligible source as a state conflict; the Worker's own check answers 422.
      if (code && CPO_ERRORS[code]) return reply(code, request, env, code === "CPO_SOURCE_NOT_ELIGIBLE" ? 409 : undefined);
    }
    if (sqlstate.startsWith("22") || sqlstate === "23514") return reply("CPO_PAYLOAD_INVALID", request, env);
    console.error("Customer-paid order request failed", { requestId: workerRequestId(request), sqlstate, error: String(error?.message || error).slice(0, 300) });
    return reply("CPO_UNAVAILABLE", request, env);
  }

  async function authorize(request, env, roles) {
    const actor = await requireRoles(request, env, [...roles]);
    // requireRoles lets admin through some routes; keep the role list exact.
    if (!actor || !roles.includes(actor.role)) throw new CustomerPaidError("AW_ACTOR_INVALID");
    const actorUserId = Number(actor.sub || actor.id);
    if (!Number.isSafeInteger(actorUserId) || actorUserId <= 0) throw new CustomerPaidError("AW_ACTOR_INVALID");
    return actorUserId;
  }

  async function access(request, env, roles) {
    if (env?.CUSTOMER_PAID_ORDERS_HTTP_ENABLED !== "true") throw new CustomerPaidError("CPO_DISABLED");
    const actorUserId = await authorize(request, env, roles);
    const database = getDatabase(env);
    if (!database?.customerPaidOrders) throw new CustomerPaidError("CPO_UNAVAILABLE");
    return { actorUserId, database, store: database.customerPaidOrders };
  }

  const handle = (fn) => async (request, params, env) => {
    try {
      return await fn(request, params || {}, env);
    } catch (error) {
      return failure(error, request, env);
    }
  };

  // A write: Idempotency-Key, then the body, then an optional check, then one RPC.
  const command = ({ name, method, normalize, check = null, creates = false }) => handle(async (request, params, env) => {
    const a = await access(request, env, CUSTOMER_PAID_ROLES.write);
    const key = idempotencyKey(request);
    const input = { ...(creates ? {} : { orderId: pathId(params.id) }), ...normalize(await readBoundedJson(request)) };
    if (check) await check(input, a);
    const fingerprint = await commandFingerprint(name, input);
    const { orderId, ...fields } = input;
    const result = await a.store[method]({
      ...(creates ? { payload: fields } : { orderId, ...fields }),
      actorUserId: a.actorUserId, idempotencyKey: key, fingerprint, workerRequestId: workerRequestId(request),
    });
    return json(result, creates && result?.replayed === false ? 201 : 200, request, env);
  });

  async function requireDeliverySource({ sourceOrderId }, { database }) {
    if (!sourceOrderId) return;
    const row = await database.serviceOrders.getById(sourceOrderId);
    if (!row || !isDeliveryOnlyOrder(mapOrder(row))) throw new CustomerPaidError("CPO_SOURCE_NOT_ELIGIBLE");
  }

  return {
    status: handle(async (request, _params, env) => {
      await authorize(request, env, CUSTOMER_PAID_ROLES.read);
      return json({ enabled: env?.CUSTOMER_PAID_ORDERS_HTTP_ENABLED === "true" }, 200, request, env);
    }),
    read: handle(async (request, params, env) => {
      const a = await access(request, env, CUSTOMER_PAID_ROLES.read);
      return json(await a.store.read({ orderId: pathId(params.id) }), 200, request, env);
    }),
    listBySource: handle(async (request, _params, env) => {
      const a = await access(request, env, CUSTOMER_PAID_ROLES.read);
      const value = new URL(request.url).searchParams.get("sourceOrderId") || "";
      const sourceOrderId = /^[1-9]\d{0,15}$/.test(value) ? Number(value) : 0;
      if (!Number.isSafeInteger(sourceOrderId) || sourceOrderId <= 0) throw new CustomerPaidError("CPO_PAYLOAD_INVALID");
      return json({ orders: await a.store.listBySource({ sourceOrderId }) }, 200, request, env);
    }),
    create: command({ name: "cpo_create_order", method: "create", normalize: normalizeCreate, check: requireDeliverySource, creates: true }),
    submit: command({ name: "cpo_submit_for_payment", method: "submit", normalize: normalizeSubmit }),
    cancel: command({ name: "cpo_cancel_order", method: "cancel", normalize: normalizeCancel }),
    confirmPrice: command({ name: "cpo_confirm_customer_price", method: "confirmPrice", normalize: normalizeConfirmPrice }),
  };
}
