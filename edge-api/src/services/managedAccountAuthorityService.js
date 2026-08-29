import { evaluateManagedAccountAuthority } from "./managedAccountAuthorityPolicy.js";

function applicationId(value, label) {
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

function actorApplicationId(actor) {
  return applicationId(actor?.sub ?? actor?.id, "Actor id");
}

function actorWorkspaceRoles(actor) {
  return [
    ...(Array.isArray(actor?.roles) ? actor.roles : []),
    ...(Array.isArray(actor?.workspaceRoles) ? actor.workspaceRoles : []),
  ];
}

export function createManagedAccountAuthorityService({ systemAuthority }) {
  if (!systemAuthority || typeof systemAuthority.isSystemOwner !== "function") {
    throw new TypeError("systemAuthority.isSystemOwner is required");
  }

  return {
    async authorizeCreate(env, actor, nextRoles) {
      const actorId = actorApplicationId(actor);
      const actorIsOwner = await systemAuthority.isSystemOwner(env, actorId);
      return evaluateManagedAccountAuthority({
        actorRole: actor?.role,
        actorRoles: actorWorkspaceRoles(actor),
        actorIsOwner,
        operation: "create",
        nextRoles,
      });
    },

    async authorizeMutation(env, actor, input = {}) {
      const actorId = actorApplicationId(actor);
      const targetId = applicationId(input.targetId, "Target id");
      const [actorIsOwner, targetIsOwner] = await Promise.all([
        systemAuthority.isSystemOwner(env, actorId),
        systemAuthority.isSystemOwner(env, targetId),
      ]);
      return evaluateManagedAccountAuthority({
        actorRole: actor?.role,
        actorRoles: actorWorkspaceRoles(actor),
        actorIsOwner,
        targetIsOwner,
        isSelf: actorId === targetId,
        operation: input.operation,
        currentRole: input.currentRole,
        currentRoles: input.currentRoles,
        nextRole: input.nextRole,
        nextRoles: input.nextRoles,
        nextStatus: input.nextStatus,
        allowNonAdminActor: input.allowNonAdminActor,
      });
    },
  };
}
