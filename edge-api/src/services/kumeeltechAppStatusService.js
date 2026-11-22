// Old com.example names stay accepted for installs made before the 2026-11-22 package rename.
const PACKAGES = new Set(["app.trkeebpro.technician", "app.trkeebpro.technician.staging", "com.example.kumeeltech", "com.example.kumeeltech.staging"]);
const INSTALLATION_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
export const KUMEELTECH_RECHECK_SECONDS = 15 * 60;

const clean = (value, max) => String(value ?? "").trim().slice(0, max);

/**
 * The field app's control decision (POST /api/kumeeltech/app-status), with no shared secret.
 * The answer is explicit, allowed or blocked with a reason, and fails closed: an error answers
 * 503 so the app shows "cannot verify" rather than treating the failure as allowed. A session the
 * server accepts binds the installation to that session's account; the body never names one.
 */
export function createKumeeltechAppStatusService({
  json, readJson, readActiveUser, isApplicationEnabled, readControl, upsertDevice,
  defaultDisabledMessage = "", now = () => new Date(),
}) {
  async function post(request, env) {
    const body = await readJson(request).catch(() => ({}));
    const installationId = clean(body?.installationId, 64).toLowerCase();
    const packageName = clean(body?.packageName, 160);
    if (!INSTALLATION_PATTERN.test(installationId) || !PACKAGES.has(packageName)) {
      return json({ message: "A valid KumeelTech installation identity is required", code: "INVALID_INSTALLATION" }, 400, request, env);
    }
    const device = {
      deviceId: installationId,
      packageName,
      appVersionName: clean(body.appVersionName, 40),
      appVersionCode: Math.max(0, Number(body.appVersionCode || 0) || 0),
      platform: "android",
      manufacturer: clean(body.manufacturer, 80),
      model: clean(body.model, 120),
      androidSdk: Math.max(0, Number(body.androidSdk || 0) || 0),
      ipAddress: clean(request.headers.get("CF-Connecting-IP"), 120),
      userAgent: clean(request.headers.get("User-Agent"), 300),
    };
    try {
      const user = String(request.headers.get("Authorization") || "").startsWith("Bearer ")
        ? await readActiveUser(request, env).catch(() => null)
        : null;
      const control = await readControl();
      const saved = await upsertDevice({ ...device, ...(Number(user?.sub) > 0 ? { lastUserId: Number(user.sub) } : {}) });
      if (!saved) throw new Error("device was not recorded");
      const minVersionCode = Number(control?.minVersionCode || 0) || 0;
      const reason = !isApplicationEnabled(env) || control?.enabled === false
        ? "app_disabled"
        : saved.allowed === false
          ? "device_blocked"
          : minVersionCode > 0 && device.appVersionCode > 0 && device.appVersionCode < minVersionCode
            ? "update_required"
            : null;
      const message = {
        app_disabled: control?.message || defaultDisabledMessage,
        device_blocked: "تم إيقاف هذا الجهاز من الإدارة.",
        update_required: "يرجى تحديث التطبيق إلى آخر إصدار من الإدارة.",
      }[reason] || "";
      return json({
        decision: reason ? "blocked" : "allowed",
        reason,
        message,
        allowForSeconds: (Number(control?.weeklyCheckIntervalDays || 7) || 7) * 86400,
        recheckAfterSeconds: KUMEELTECH_RECHECK_SECONDS,
        minVersionCode,
        boundToAccount: Number(user?.sub) > 0,
        checkedAt: now().toISOString(),
      }, 200, request, env);
    } catch (error) {
      console.warn("KumeelTech app status could not be decided", { message: String(error?.message || error).slice(0, 200) });
      return json({ decision: "unknown", retryable: true, message: "Could not verify the app status." }, 503, request, env);
    }
  }
  return { post };
}
