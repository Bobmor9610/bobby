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

  return {
    async listForUser(env, userId) {
      return await isSystemOwner(env, userId) ? [SYSTEM_OWNER_AUTHORITY] : [];
    },
    isSystemOwner,
    async requireSystemOwner(env, actor) {
      if (String(actor?.role || "").trim() !== "admin") return null;
      return await isSystemOwner(env, actor?.sub || actor?.id) ? actor : null;
    },
  };
}
