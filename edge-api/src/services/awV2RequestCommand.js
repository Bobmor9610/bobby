// edge-api/src/services/awV2RequestCommand.js
// Request-scoped command wrapper: same flow as runtime.command, but when the database refuses with a
// version or state conflict the 409 also carries the current request row (spec 6.1). The extra read
// goes through the actor-scoped aw_read_request RPC; if it fails the plain 409 is returned.
import { commandFingerprint, idempotencyKey, readBoundedJson, workerRequestId } from "./awV2Common.js";

const CONFLICT_CODES = new Set(["AW_VERSION_CONFLICT", "AW_INVALID_STATE"]);

export function createRequestCommand(runtime) {
  const { access, failure, json } = runtime;
  return ({ area, roles, method, command: name, normalize, creates = false }) => async (request, params, env) => {
    let a = null;
    let input = null;
    try {
      a = await access(request, env, { area, roles, write: true });
      const key = idempotencyKey(request);
      input = await normalize(await readBoundedJson(request), params || {}, a);
      const fingerprint = await commandFingerprint(name, input);
      const result = await a.awV2[method]({ ...input, idempotencyKey: key, fingerprint, actorUserId: a.userId, workerRequestId: workerRequestId(request) });
      return json(result, creates && result?.replayed === false ? 201 : 200, request, env);
    } catch (error) {
      const response = failure(error, request, env);
      if (response.status !== 409 || !a || !input?.requestId) return response;
      try {
        const body = await response.clone().json();
        if (!CONFLICT_CODES.has(body?.code)) return response;
        const current = await a.awV2.get({ requestId: input.requestId, actorUserId: a.userId, actorRole: a.role });
        return json({ ...body, current }, 409, request, env);
      } catch {
        return response;
      }
    }
  };
}
