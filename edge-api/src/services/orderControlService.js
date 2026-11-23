import { readAssignmentWriteConflict } from "./assignmentWriteConflict.js";
import {createZamilCaptureService,isZamilSourceInput,zamilCaptureFailure,zamilCaptureFailureDetail} from './zamilCaptureService.js';
import {
  findZamilOrderDateChange,
  validateOrderControlCommand,
} from "./orderControlPolicy.js";

const EMPTY_PAYLOAD_ACTIONS = new Set(["order.cancel", "order.approve_proof", "order.override_closure", "order.archive", "order.restore"]);
const CORE_FIELDS = new Set([
  "customerName", "phone", "secondaryPhone", "whatsappPhone", "district", "city", "addressText",
  "landmark", "mapLink", "acType", "acCount", "workType", "priority", "preferredDate", "preferredTime",
  "scheduledDate", "scheduledTime", "coordinationNote",
]);
const REFERENCE_FIELDS = new Set(["requestNumber", "soId", "woId"]);

function errorResult(message, code, status = 400) {
  return { message, code, status };
}

function ownKeys(value) {
  return value && typeof value === "object" && !Array.isArray(value) ? Object.keys(value) : [];
}

function assertAllowedKeys(payload, allowed) {
  const keys = ownKeys(payload);
  if (keys.some((key) => !allowed.has(key))) {
    throw errorResult("Order control payload contains unsupported fields", "ORDER_CONTROL_PAYLOAD_INVALID");
  }
  return keys;
}

function cleanText(value, maxLength = 500) {
  return String(value ?? "").trim().slice(0, maxLength);
}

export function normalizeOrderControlPayload(action, value) {
  const payload = value && typeof value === "object" && !Array.isArray(value) ? value : {};
  if (EMPTY_PAYLOAD_ACTIONS.has(action)) {
    if (ownKeys(payload).length) throw errorResult("This action does not accept a payload", "ORDER_CONTROL_PAYLOAD_INVALID");
    return {};
  }
  if (action === "order.assign") {
    assertAllowedKeys(payload, new Set(["technicianId"]));
    if (!("technicianId" in payload)) throw errorResult("technicianId is required", "ORDER_CONTROL_PAYLOAD_INVALID");
    if (payload.technicianId === null || payload.technicianId === "") return { technicianId: null };
    const technicianId = Number(payload.technicianId);
    if (!Number.isSafeInteger(technicianId) || technicianId <= 0) {
      throw errorResult("technicianId must be a positive integer or null", "ORDER_CONTROL_PAYLOAD_INVALID");
    }
    return { technicianId };
  }
  if (action === "order.change_status") {
    assertAllowedKeys(payload, new Set(["status"]));
    const status = cleanText(payload.status, 40).toLowerCase();
    if (!["pending", "scheduled", "in_transit"].includes(status)) {
      throw errorResult("Use the dedicated cancel or closure command for terminal status", "ORDER_CONTROL_PAYLOAD_INVALID");
    }
    return { status };
  }
  if (action === "order.correct_references") {
    const keys = assertAllowedKeys(payload, REFERENCE_FIELDS);
    const normalized = Object.fromEntries(keys.map((key) => [key, cleanText(payload[key], 160)]));
    if (!Object.values(normalized).some(Boolean)) {
      throw errorResult("At least one non-empty order reference is required", "ORDER_CONTROL_PAYLOAD_INVALID");
    }
    return normalized;
  }
  if (action === "order.edit_core") {
    const keys = assertAllowedKeys(payload, CORE_FIELDS);
    if (!keys.length) throw errorResult("At least one core field is required", "ORDER_CONTROL_PAYLOAD_INVALID");
    const normalized = {};
    for (const key of keys) {
      if (key === "acCount") {
        const count = Number(payload[key]);
        if (!Number.isSafeInteger(count) || count < 1 || count > 1000) {
          throw errorResult("acCount must be an integer between 1 and 1000", "ORDER_CONTROL_PAYLOAD_INVALID");
        }
        normalized[key] = count;
      } else if (key === "priority") {
        const priority = cleanText(payload[key], 40).toLowerCase();
        if (!["normal", "urgent"].includes(priority)) {
          throw errorResult("priority must be normal or urgent", "ORDER_CONTROL_PAYLOAD_INVALID");
        }
        normalized[key] = priority;
      } else {
        normalized[key] = cleanText(payload[key], key === "coordinationNote" ? 2000 : 500);
      }
    }
    return normalized;
  }
  throw errorResult("Unsupported order control action", "ORDER_CONTROL_ACTION_FORBIDDEN", 403);
}

function commandRequestMetadata(request) {
  const requestId = String(request?.headers?.get("CF-Ray") || request?.headers?.get("X-Request-ID") || "").trim().slice(0, 120);
  return requestId ? { requestId } : {};
}

export function createOrderControlService({
  json,
  readJson,
  requireRoles,
  readActiveUser,
  getDatabase,
  systemAuthority,
  readServiceOrderById,
  requestProvider,
}) {
  async function executeOrderControlCommand(request, id, env) {
    const actor = await requireRoles(request, env, ["admin"]);
    if (!actor) {
      const active = typeof readActiveUser === "function" ? await readActiveUser(request, env) : null;
      return json({ message: active ? "Admin access required" : "Authentication required" }, active ? 403 : 401, request, env);
    }
    const orderId = Number(id);
    if (!Number.isSafeInteger(orderId) || orderId <= 0) {
      return json({ message: "Invalid order id", code: "ORDER_CONTROL_ORDER_INVALID" }, 400, request, env);
    }
    const database = getDatabase(env);
    const order = await database.serviceOrders.getById(orderId);
    if (!order) return json({ message: "Order not found" }, 404, request, env);

    const body = await readJson(request);
    const action = String(body?.action || "").trim();
    const capabilities = await systemAuthority.listOrderCapabilities(env, actor, order);
    const validation = validateOrderControlCommand({
      action,
      order,
      capabilities,
      reason: body?.reason,
      confirmationReference: body?.confirmationReference,
      expectedVersion: body?.expectedVersion,
    });
    if (validation) {
      const status = validation.code === "ORDER_CONTROL_ACTION_FORBIDDEN"
        ? 403
        : validation.code === "ORDER_CONTROL_CONFIRMATION_MISMATCH" ? 409 : 400;
      return json({ message: validation.message, code: validation.code }, status, request, env);
    }
    if (String(body?.reason || "").trim().length > 1000) {
      return json({ message: "Reason must be 1000 characters or fewer", code: "ORDER_CONTROL_REASON_REQUIRED" }, 400, request, env);
    }

    let payload;
    try {
      payload = normalizeOrderControlPayload(action, body?.payload);
    } catch (error) {
      return json({ message: error.message, code: error.code }, error.status || 400, request, env);
    }
    // Owner decision 2026-11-12: the system owner's authority over this command does not make
    // the local field a substitute for Zamil's appointment date.
    const zamilDateChange = action === "order.edit_core" ? findZamilOrderDateChange(order, payload) : "";
    if (zamilDateChange) {
      return json({
        message: "This is a Zamil order: its appointment date is set in Zamil and synchronized to RentIT",
        code: "ZAMIL_DATE_SOURCE_OWNED",
        field: zamilDateChange,
      }, 409, request, env);
    }

    const capturedReference=action==='order.correct_references'&&database.provider==='supabase'&&isZamilSourceInput(order);
    // A command built on an already-superseded version cannot apply; reject it before
    // spending a provider read. The SQL command still re-checks the version under lock.
    if(capturedReference&&order.control_version!=null&&Number(order.control_version)!==Number(body.expectedVersion)){
      return json({message:"Order changed in another session; refresh and retry",code:"ORDER_CONTROL_VERSION_CONFLICT",controlVersion:Number(order.control_version)},409,request,env);
    }
    let result;
    try {
      const command={
        orderId,
        action,
        expectedVersion: Number(body.expectedVersion),
        actorUserId: Number(actor.id || actor.sub),
        reason: String(body.reason).trim(),
        confirmationReference: String(body.confirmationReference).trim(),
        payload,
        actor: {
          id: Number(actor.id || actor.sub),
          name: String(actor.name || "").trim(),
          email: String(actor.email || "").trim(),
          role: "admin",
        },
        requestMetadata: commandRequestMetadata(request),
      };
      result=capturedReference
        ?await createZamilCaptureService({database,env,requestProvider}).correctReferences(order,command)
        :await database.orderControl.applyCommand(command);
    } catch (error) {
      if(error?.code==='42501'&&String(error.message||'').includes('SYSTEM_OWNER_REQUIRED'))return json({code:'SYSTEM_OWNER_REQUIRED',message:'System owner access required'},403,request,env);
      const conflict = readAssignmentWriteConflict(error);
      if(!conflict&&capturedReference){const failure=zamilCaptureFailure(error);return json(failure,failure.status,request,env,{'x-rentit-incident-detail':zamilCaptureFailureDetail(error)});}
      if (!conflict) throw error;
      return json({code:conflict.reasonCode,retryable:conflict.retryable,
        message:conflict.retryable ? "Orders are being updated; retry in a moment" : "Check order facts and manager eligibility and coverage",
      },409,request,env);
    }

    if (result?.outcome === "version_conflict") {
      return json({
        message: "Order changed in another session; refresh and retry",
        code: "ORDER_CONTROL_VERSION_CONFLICT",
        controlVersion: Number(result.control_version ?? result.controlVersion ?? 0),
      }, 409, request, env);
    }
    if (result?.outcome === "not_found") return json({ message: "Order not found" }, 404, request, env);
    if (result?.outcome !== "updated") {
      const code = String(result?.code || "ORDER_CONTROL_COMMAND_REJECTED");
      return json({ message: "Order control command was rejected", code }, 409, request, env);
    }

    const updated = await readServiceOrderById(env, orderId);
    return json({ order: updated, controlEventId: Number(result.event_id || result.eventId || 0) || null }, 200, request, env);
  }

  return { executeOrderControlCommand };
}
