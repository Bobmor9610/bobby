function normalizeRole(value) {
  return String(value || "").trim();
}

function positiveApplicationUserId(value, label) {
  const id = typeof value === "number"
    ? value
    : typeof value === "string" && /^[1-9]\d*$/.test(value)
      ? Number(value)
      : 0;
  if (!Number.isSafeInteger(id) || id <= 0) {
    throw new TypeError(`${label} must be a positive application user id`);
  }
  return id;
}

function normalizeRoles(primaryRole, values = []) {
  return Array.from(new Set([
    primaryRole,
    ...(Array.isArray(values) ? values : [values]),
  ].map(normalizeRole).filter(Boolean)));
}

export function createManagedTechnicianAuthorityGuard({
  managedAccountAuthorityHandler,
  readCurrentRoles,
} = {}) {
  if (!managedAccountAuthorityHandler || typeof managedAccountAuthorityHandler.runMutation !== "function") {
    throw new TypeError("managedAccountAuthorityHandler.runMutation is required");
  }
  if (typeof readCurrentRoles !== "function") {
    throw new TypeError("readCurrentRoles is required");
  }

  async function runMutation({
    request,
    env,
    actor,
    existingAccount,
    operation,
    nextStatus = "active",
    currentRoles,
    onAuthorized,
  } = {}) {
    const targetId = positiveApplicationUserId(
      existingAccount?.user_id,
      "Target user id",
    );
    const currentRole = normalizeRole(existingAccount?.role || "technician") || "technician";
    const roles = normalizeRoles(
      currentRole,
      currentRoles === undefined
        ? await readCurrentRoles(env, targetId, currentRole)
        : currentRoles,
    );

    return managedAccountAuthorityHandler.runMutation({
      request,
      env,
      actor,
      input: {
        targetId,
        operation,
        currentRole,
        currentRoles: roles,
        nextRole: currentRole,
        nextRoles: roles,
        nextStatus: normalizeRole(nextStatus) || "active",
        allowNonAdminActor: true,
      },
      onAuthorized,
    });
  }

  return {
    async runUpdate(options = {}) {
      return runMutation({ ...options, operation: "update" });
    },
    async runDelete(options = {}) {
      return runMutation({ ...options, operation: "delete" });
    },
  };
}
