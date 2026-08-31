const ADMIN_ROLES = ["admin"];
const AC_TYPES = new Set(["split", "window", "concealed", "package", "duct", "cassette", "other"]);
const CODE_PATTERN = /^[a-z][a-z0-9_]{1,39}$/;

function invalid(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function normalizeItems(value) {
  if (!Array.isArray(value) || value.length < 1 || value.length > 100) throw invalid("Device catalog must contain 1 to 100 items");
  const seen = new Set();
  const items = value.map((raw, index) => {
    const code = String(raw?.code || "").trim().toLowerCase();
    const nameAr = String(raw?.nameAr || "").trim();
    const nameEn = String(raw?.nameEn || "").trim();
    const acType = String(raw?.acType || "").trim().toLowerCase();
    if (!CODE_PATTERN.test(code) || seen.has(code)) throw invalid(`Invalid or duplicate device code at item ${index + 1}`);
    if (nameAr.length < 2 || nameAr.length > 120 || nameEn.length < 2 || nameEn.length > 120) throw invalid(`Invalid device name at item ${index + 1}`);
    if (!AC_TYPES.has(acType)) throw invalid(`Invalid AC type at item ${index + 1}`);
    seen.add(code);
    return { code, nameAr, nameEn, acType, aliases: (Array.isArray(raw?.aliases) ? raw.aliases : []).map((item) => String(item).trim()).filter(Boolean).slice(0, 20),
      isActive: raw?.isActive !== false, sortOrder: Math.max(0, Math.min(10000, Number(raw?.sortOrder) || (index + 1) * 10)) };
  });
  if (!items.some((item) => item.isActive)) throw invalid("At least one active device type is required");
  return items;
}

export function createDeviceCatalogService({ json, requireRoles, readActiveUser, readJson, getDatabase }) {
  async function authorize(request, env) {
    const user = await requireRoles(request, env, ADMIN_ROLES);
    if (user) return { user };
    const active = await readActiveUser(request, env);
    return { response: json({ message: active ? "Admin access required" : "Authentication required" }, active ? 403 : 401, request, env) };
  }

  async function getAdminDeviceCatalog(request, env) {
    const access = await authorize(request, env);
    if (!access.user) return access.response;
    return json(await getDatabase(env).referenceCatalogs.getDeviceCatalog(), 200, request, env);
  }

  async function updateAdminDeviceCatalog(request, env) {
    const access = await authorize(request, env);
    if (!access.user) return access.response;
    const body = await readJson(request);
    const expectedRevision = Number(body?.expectedRevision);
    if (!Number.isInteger(expectedRevision) || expectedRevision < 1) throw invalid("A valid expected revision is required");
    const items = normalizeItems(body?.items);
    const result = await getDatabase(env).referenceCatalogs.replaceDeviceCatalog({ expectedRevision, items, actor: access.user });
    if (result?.outcome === "stale_revision") {
      return json({ message: "Device catalog changed in another session", code: "STALE_DEVICE_CATALOG", revision: Number(result.revision) }, 409, request, env);
    }
    return json(await getDatabase(env).referenceCatalogs.getDeviceCatalog(), 200, request, env);
  }

  return { getAdminDeviceCatalog, updateAdminDeviceCatalog };
}
