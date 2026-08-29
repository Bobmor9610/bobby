function deniedResponse(json, decision, request, env) {
  return json({
    message: decision.message,
    code: decision.code,
  }, decision.code === "last_owner_protected" ? 409 : 403, request, env);
}

function unavailableResponse(json, request, env) {
  return json({
    message: "System authority verification is temporarily unavailable",
    code: "system_authority_unavailable",
  }, 503, request, env);
}

export function createManagedAccountAuthorityHandler({ managedAccountAuthority, json }) {
  if (!managedAccountAuthority || typeof json !== "function") {
    throw new TypeError("managed account authority and JSON response dependencies are required");
  }

  async function runAuthorized(authorize, { request, env, onAuthorized }) {
    let decision;
    try {
      decision = await authorize();
    } catch {
      return unavailableResponse(json, request, env);
    }

    if (!decision?.allowed) {
      return deniedResponse(json, decision || {
        code: "system_owner_required",
        message: "System owner authority is required for this account operation",
      }, request, env);
    }

    return await onAuthorized();
  }

  return {
    async runCreate({ request, env, actor, nextRoles, onAuthorized }) {
      return runAuthorized(
        () => managedAccountAuthority.authorizeCreate(env, actor, nextRoles),
        { request, env, onAuthorized },
      );
    },

    async runMutation({ request, env, actor, input, onAuthorized }) {
      return runAuthorized(
        () => managedAccountAuthority.authorizeMutation(env, actor, input),
        { request, env, onAuthorized },
      );
    },
  };
}
