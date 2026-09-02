import { getOrderControlCapabilities } from "./orderControlPolicy.js";

export const SYSTEM_OWNER_AUTHORITY = "system_owner";

export function normalizeSystemAuthorities(values = []) {
  return [...new Set((Array.isArray(values) ? values : [values])
    .map((value) => String(value || "").trim())
    .filter((value) => value === SYSTEM_OWNER_AUTHORITY))];
}

export function createSystemAuthorityService({ getDatabase }) {
  async function isSystemOwner(env, userId) {
    const id = typeof userId === "number"
      ? userId
      : typeof userId === "string" && /^[1-9]\d*$/.test(userId)
        ? Number(userId)
        : 0;
    if (!Number.isSafeInteger(id) || id <= 0) return false;
    return Boolean(await getDatabase(env).systemAuthority
      .getActiveGrantForUser(id, SYSTEM_OWNER_AUTHORITY));
  }

  async function listOrderCapabilities(env, actor, order, options = {}) {
    const owner = String(actor?.role || "").trim() === "admin"
      && await isSystemOwner(env, actor?.sub || actor?.id);
    return getOrderControlCapabilities({
      isSystemOwner: owner,
      order,
      archived: options.archived === true,
    });
  }

  return {
    async listForUser(env, userId) {
      return await isSystemOwner(env, userId) ? [SYSTEM_OWNER_AUTHORITY] : [];
    },
    isSystemOwner,
    async requireSystemOwner(env, actor) {
      if (String(actor?.role || "").trim() !== "admin") return null;
      return await isSystemOwner(env, actor?.sub || actor?.id) ? actor : null;
    },
    listOrderCapabilities,
    async requireOrderCapability(env, actor, order, capability, options = {}) {
      const capabilities = await listOrderCapabilities(env, actor, order, options);
      return capabilities.includes(capability) ? actor : null;
    },
  };
}
