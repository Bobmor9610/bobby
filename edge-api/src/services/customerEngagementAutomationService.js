const WRITE_ROLES = Object.freeze(["admin", "customer_service"]);

export function createCustomerEngagementAutomationService(deps = {}) {
  const { json, requireRoles, readActiveUser, getDatabase } = deps;

  async function materialize(request, env) {
    const actor = typeof requireRoles === "function" ? await requireRoles(request, env, WRITE_ROLES) : null;
    if (!actor) {
      const activeUser = typeof readActiveUser === "function" ? await readActiveUser(request, env) : null;
      return json(
        { message: activeUser ? "Customer engagement access required" : "Authentication required" },
        activeUser ? 403 : 401,
        request,
        env,
      );
    }

    try {
      const actorUserId = positive(actor.sub ?? actor.id);
      const actorRole = role(actor.role, WRITE_ROLES);
      const result = await storeFor(env, getDatabase).materializeFollowUps({
        requestedByUserId: actorUserId,
        requestedByRole: actorRole,
        limit: 100,
      });
      return json(mapResult(result), 200, request, env);
    } catch (error) {
      return errorResponse(error, request, env, json);
    }
  }

  async function materializeScheduled(env) {
    const result = await storeFor(env, getDatabase).materializeFollowUps({
      requestedByUserId: null,
      requestedByRole: "system",
      limit: 250,
    });
    return mapResult(result);
  }

  return { materialize, materializeScheduled };
}

function storeFor(env, getDatabase) {
  const store = typeof getDatabase === "function" ? getDatabase(env)?.customerEngagement : null;
  if (!store || typeof store.materializeFollowUps !== "function") {
    const error = new Error("Customer engagement storage is unavailable");
    error.code = "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE";
    throw error;
  }
  return store;
}

function mapResult(value) {
  if (!plainObject(value) || value.outcome !== "materialized") throw contractError();
  return {
    outcome: "materialized",
    createdCount: count(value.created_count),
    skippedNoAssigneeCount: count(value.skipped_no_assignee_count),
    limit: positive(value.limit),
    generatedAt: instant(value.generated_at),
  };
}

function errorResponse(error, request, env, json) {
  const code = String(error?.code || "");
  if (code === "CUSTOMER_ENGAGEMENT_STORAGE_UNAVAILABLE") {
    return json({ message: "Customer engagement storage is unavailable", code }, 503, request, env);
  }
  if (code === "CUSTOMER_ENGAGEMENT_ACCESS_DENIED" || error?.status === 403) {
    return json({ message: "Customer engagement access required", code: "CUSTOMER_ENGAGEMENT_ACCESS_DENIED" }, 403, request, env);
  }
  if (code === "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID") {
    return json({ message: "Customer engagement provider contract is invalid", code }, 502, request, env);
  }
  return json({ message: "Unable to refresh customer follow-ups", code: "CUSTOMER_ENGAGEMENT_AUTOMATION_ERROR" }, 500, request, env);
}

function plainObject(value) { return Boolean(value) && typeof value === "object" && !Array.isArray(value); }
function contractError() { const error = new Error("Customer engagement provider contract is invalid"); error.code = "CUSTOMER_ENGAGEMENT_PROVIDER_CONTRACT_INVALID"; return error; }
function count(value) { const number = Number(value); if (!Number.isSafeInteger(number) || number < 0) throw contractError(); return number; }
function positive(value) { const number = Number(value); if (!Number.isSafeInteger(number) || number <= 0) throw contractError(); return number; }
function instant(value) { if (typeof value !== "string" || !Number.isFinite(Date.parse(value))) throw contractError(); return value; }
function role(value, allowed) { const normalized = String(value || "").trim().toLowerCase(); if (!allowed.includes(normalized)) throw contractError(); return normalized; }
