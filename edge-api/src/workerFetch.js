import { dispatchRoute } from "./routeDispatcher.js";
import { createRouteHandlers } from "./routeHandlers.js";
import { matchRoute } from "./routeMatcher.js";
import {
  buildCorsHeaders,
  enforceSecurityRateLimit,
  hasValidProviderSyncToken,
  hasValidVpsAutomationToken,
  isApplicationEnabled,
  isProductionRuntime,
  isTrustedApiRequest,
  isCrossSiteCookieWrite,
} from "./modules/securityGateway.js";
import { json } from "./modules/responseHelpers.js";
import { applyRequestBodyLimit, isRequestBodyLimitExceeded, requestBodyLimitError } from "./modules/requestBodyLimit.js";
import { hasUnverifiedBearer } from "./middleware/authRequest.js";
import { createSupabaseSqlCompatBinding } from "./db/supabaseAdapter.js";
import { classifyMonitoringIncident, recordMonitoringIncident } from "./services/monitoringService.js";
import { orderGuardFailure } from "./services/customerPaidOrdersInput.js";
import {
  buildRequestCompletionEvent,
  createRequestObservation,
  emitRequestCompletionLog,
  finalizeObservedResponse,
} from "./services/requestObservability.js";

export function createWorkerFetchHandler(options = {}) {
  const {
    buildCors = buildCorsHeaders,
    dispatch = dispatchRoute,
    createHandlers = createRouteHandlers,
    getRouteHandlerDependencies,
    isProduction = isProductionRuntime,
    isEnabled = isApplicationEnabled,
    isTrustedApi = isTrustedApiRequest,
    rateLimit = enforceSecurityRateLimit,
    jsonResponse = json,
    match = matchRoute,
    enforcePasswordChange = async () => null,
  } = options;

  return async function fetchHandler(request, env, executionContext, supabaseContext) {
    const observation = createRequestObservation(request, Date.now(), {
      detailTiming: String(env?.ENVIRONMENT || "").trim().toLowerCase() === "staging",
    });
    request = observation.request;
    let runtimeEnv = env;
    if (
      String(env.DB_PROVIDER || "supabase").toLowerCase() === "supabase" &&
      String(env.SUPABASE_SQL_COMPAT_ENABLED || "").trim().toLowerCase() === "true"
    ) {
      runtimeEnv = Object.create(env);
      Object.defineProperty(runtimeEnv, "DB", {
        value: createSupabaseSqlCompatBinding(env),
        enumerable: true,
      });
    }
    const corsHeaders = buildCors(request, runtimeEnv);

    if (request.method === "OPTIONS") {
      return finalizeObservedResponse(new Response(null, { status: 204, headers: corsHeaders }), observation);
    }

    try {
      const url = new URL(request.url);
      const path = url.pathname;
      const providerSyncPath = path === "/api/provider-sync/orders";
      const trustedProviderSyncRequest = path === "/api/provider-sync/orders" && hasValidProviderSyncToken(request, runtimeEnv);
      const vpsAutomationPath = path === "/api/internal/operations/orders/auto-assign";
      const trustedVpsAutomationRequest = vpsAutomationPath && hasValidVpsAutomationToken(request, runtimeEnv);
      const trustedServiceRequest = trustedProviderSyncRequest || trustedVpsAutomationRequest;

      if ((providerSyncPath && !trustedProviderSyncRequest) || (vpsAutomationPath && !trustedVpsAutomationRequest)) {
        return observeResponse(
          jsonResponse({ message: "Service authentication required" }, 403, request, runtimeEnv),
          request,
          runtimeEnv,
          executionContext,
          null,
          observation
        );
      }

      if (
        path.startsWith("/api/") &&
        path !== "/api/health" &&
        path !== "/api/technician/runtime" &&
        path !== "/api/kumeeltech/app-status" &&
        path !== "/api/tarkib-pro/app-status" &&
        !isEnabled(runtimeEnv)
      ) {
        return observeResponse(
          jsonResponse({ message: "Service disabled by kill switch", enabled: false }, 503, request, runtimeEnv),
          request,
          runtimeEnv,
          executionContext,
          null,
          observation
        );
      }

      if (path.startsWith("/api/") && isProduction(runtimeEnv) && !trustedServiceRequest && !providerSyncPath && !vpsAutomationPath) {
        const missing = [];
        if (!String(runtimeEnv.INTERNAL_PROXY_SECRET || "").trim()) missing.push("INTERNAL_PROXY_SECRET");
        if (!String(runtimeEnv.JWT_SECRET || "").trim()) missing.push("JWT_SECRET");
        if (missing.length) {
          return observeResponse(
            jsonResponse(
              {
                message: "Server misconfigured",
                missing,
              },
              500,
              request,
              runtimeEnv
            ),
            request,
            runtimeEnv,
            executionContext,
            null,
            observation
          );
        }
      }

      if (path.startsWith("/api/") && !isTrustedApi(request, runtimeEnv) && !providerSyncPath && !vpsAutomationPath) {
        return observeResponse(
          jsonResponse({ message: "API access must go through the protected application gateway" }, 403, request, runtimeEnv),
          request,
          runtimeEnv,
          executionContext,
          null,
          observation
        );
      }

      if (path.startsWith("/api/") && isCrossSiteCookieWrite(request, runtimeEnv)) {
        return observeResponse(
          jsonResponse({ code: "CROSS_SITE_REQUEST_REJECTED", message: "Request origin is not allowed" }, 403, request, runtimeEnv),
          request,
          runtimeEnv,
          executionContext,
          null,
          observation
        );
      }

      if (path.startsWith("/api/") || path === "/app-status" || path.startsWith("/admin/api/")) {
        const rate = await rateLimit(request, runtimeEnv);
        if (!rate.allowed) {
          return observeResponse(
            jsonResponse(
              { message: "Too many requests" },
              429,
              request,
              runtimeEnv,
              { "Retry-After": String(rate.retryAfterSeconds || 60) }
            ),
            request,
            runtimeEnv,
            executionContext,
            null,
            observation
          );
        }
      }

      const route = match(path, request.method);
      const bodyLimit = applyRequestBodyLimit(request, route?.id);
      if (bodyLimit.error) {
        return observeResponse(
          jsonResponse({ code: bodyLimit.error.code, message: bodyLimit.error.message }, bodyLimit.error.status, request, runtimeEnv),
          request, runtimeEnv, executionContext, null, observation
        );
      }
      request = bodyLimit.request;

      const passwordChangeResponse = await enforcePasswordChange(request, runtimeEnv);
      if (passwordChangeResponse) {
        return observeResponse(passwordChangeResponse, request, runtimeEnv, executionContext, null, observation);
      }

      const response = await dispatch(route, createHandlers(getRouteHandlerDependencies()), {
        request,
        url,
        env: runtimeEnv,
        executionContext,
        supabaseContext,
      });
      if (bodyLimit.state?.exceeded) {
        const limitError = requestBodyLimitError(request);
        return observeResponse(
          jsonResponse({ code: limitError.code, message: limitError.message }, limitError.status, request, runtimeEnv),
          request, runtimeEnv, executionContext, null, observation
        );
      }
      // No X-Auth-Invalidated header: the client refreshes and retries; it is not signed out.
      const answered = response?.status === 403 && hasUnverifiedBearer(request)
        ? jsonResponse({ message: "Authentication required" }, 401, request, runtimeEnv)
        : response;
      return observeResponse(answered, request, runtimeEnv, executionContext, null, observation);
    } catch (error) {
      if (isRequestBodyLimitExceeded(request, error)) {
        const limitError = requestBodyLimitError(request, error);
        const response = jsonResponse({ code: limitError.code, message: limitError.message }, limitError.status, request, runtimeEnv);
        return observeResponse(response, request, runtimeEnv, executionContext, null, observation);
      }
      const archiveConflict = error?.code === 'PT409'
        ? String(error.message || '').match(/(?:^|: )(ORDER_ARCHIVE_(?:READ_ONLY|COMMAND_REQUIRED|DELETE_REFUSED|TERMINAL_REQUIRED))$/)
        : null;
      if (archiveConflict) {
        const response = jsonResponse({message:'Restore the order before changing archived records',code:archiveConflict[1]},409,request,runtimeEnv);
        return observeResponse(response,request,runtimeEnv,executionContext,null,observation);
      }
      const guard = orderGuardFailure(error);
      if (guard) {
        const response = jsonResponse({ code: guard.code, message: guard.message }, guard.status, request, runtimeEnv);
        return observeResponse(response, request, runtimeEnv, executionContext, null, observation);
      }
      const clientError = Number(error?.status) === 400;
      const publicMessage = clientError ? readPublicBadRequestMessage(error) : "Internal error";
      const response = jsonResponse(
        clientError
          ? { message: publicMessage }
          : {
              message: "Internal error",
              error: isProduction(runtimeEnv) ? "Request failed" : error?.message || "Unknown error",
            },
        clientError ? 400 : 500,
        request,
        runtimeEnv
      );
      return observeResponse(response, request, runtimeEnv, executionContext, clientError ? null : error, observation);
    }
  };
}

function readPublicBadRequestMessage(error) {
  const message = String(error?.message || "")
    .replace(/\p{Cc}+/gu, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 120);
  return /^(Invalid\b|Cursor required\b)/.test(message) ? message : "Invalid request";
}

async function observeResponse(response, request, env, executionContext, error = null, observation = {}) {
  const observedResponse = finalizeObservedResponse(response, observation);
  const completion = buildRequestCompletionEvent(request, observedResponse, observation);
  const incident = classifyMonitoringIncident(request, observedResponse, error);
  emitRequestCompletionLog(completion, env);
  if (!incident) {
    return observedResponse;
  }

  const task = recordMonitoringIncident(env, request, {
    ...incident,
    status: Number(observedResponse?.status || 0),
    method: request.method,
    durationMs: completion.durationMs,
  }).catch((monitoringError) => {
    console.error("Monitoring incident write failed", monitoringError?.message || monitoringError);
  });

  if (executionContext?.waitUntil) {
    executionContext.waitUntil(task);
  } else {
    await task;
  }

  return observedResponse;
}
