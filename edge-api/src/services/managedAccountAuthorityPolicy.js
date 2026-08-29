const ALLOWED = Object.freeze({
  allowed: true,
  code: "allowed",
  message: "Managed account operation is allowed",
});

const DENIALS = Object.freeze({
  system_owner_required: Object.freeze({
    allowed: false,
    code: "system_owner_required",
    message: "System owner authority is required for administrator account management",
  }),
  system_owner_protected: Object.freeze({
    allowed: false,
    code: "system_owner_protected",
    message: "The system owner account is protected from this operation",
  }),
  last_owner_protected: Object.freeze({
    allowed: false,
    code: "last_owner_protected",
    message: "The active system owner cannot be deleted or deactivated",
  }),
});

function normalizedRoles(primaryRole, roles) {
  return new Set(
    [primaryRole, ...(Array.isArray(roles) ? roles : [roles])]
      .map((role) => String(role || "").trim())
      .filter(Boolean),
  );
}

function hasAdminRole(primaryRole, roles) {
  return normalizedRoles(primaryRole, roles).has("admin");
}

export function evaluateManagedAccountAuthority(input = {}) {
  const operation = String(input.operation || "").trim();
  const allowNonAdminActor = Boolean(input.allowNonAdminActor);
  const actorRolesWereProvided = input.actorRole !== undefined || input.actorRoles !== undefined;
  const actorIsAdmin = hasAdminRole(input.actorRole, input.actorRoles);
  const currentIsAdmin = hasAdminRole(input.currentRole, input.currentRoles);
  const nextIsAdmin = hasAdminRole(input.nextRole, input.nextRoles);

  if (actorRolesWereProvided && !actorIsAdmin && !allowNonAdminActor) {
    return DENIALS.system_owner_required;
  }

  if (operation === "create") {
    return nextIsAdmin && !input.actorIsOwner
      ? DENIALS.system_owner_required
      : ALLOWED;
  }

  if (input.targetIsOwner) {
    const deactivatesOwner = operation === "update" && input.nextStatus === "inactive";
    const deletesOwner = operation === "delete";
    const removesOwnerAdmin = operation === "update" && !nextIsAdmin;

    if (!input.actorIsOwner) {
      return DENIALS.system_owner_protected;
    }
    if (deactivatesOwner || deletesOwner) {
      return input.isSelf ? DENIALS.last_owner_protected : DENIALS.system_owner_protected;
    }
    if (removesOwnerAdmin) {
      return {
        ...DENIALS.last_owner_protected,
        message: "The active system owner must retain administrator authority",
      };
    }
    return ALLOWED;
  }

  if (!input.actorIsOwner && (currentIsAdmin || nextIsAdmin)) {
    return DENIALS.system_owner_required;
  }

  return ALLOWED;
}
