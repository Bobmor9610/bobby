import { json, readJson } from "./modules/responseHelpers.js";
import { buildCorsHeaders, buildSecurityHeaders } from "./modules/securityGateway.js";
import { isAdminRequestAuthorized, readAppPassword } from "./services/credentialTransport.js";

const DEFAULT_APP = "zamil-desktop";
const DEFAULT_APPS = ["accounting-desktop", "maps-dispatch", "zamil-desktop", "work-orders-manager", "work-orders-android"];
const DEFAULT_DISABLED_MESSAGE = "تم إيقاف البرنامج من الإدارة.";
const DEFAULT_BLOCKED_MESSAGE = "هذا الجهاز غير مسموح له باستخدام البرنامج.";
const DEFAULT_PASSWORD_MESSAGE = "اترك الحقل فارغا إذا لا تريد تغيير كلمة المرور.";

export function hasDesktopLicenseKv(env) {
  return Boolean(env?.LICENSE_KV);
}

function appKey(app) {
  return `app:${app}`;
}

function deviceKey(app, deviceId) {
  return `device:${app}:${deviceId}`;
}

async function getJson(kv, key, fallback) {
  const value = await kv.get(key, "json");
  return value || fallback;
}

async function putJson(kv, key, value) {
  await kv.put(key, JSON.stringify(value));
}

async function sha256Hex(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

function normalizeApp(value) {
  return String(value || DEFAULT_APP).trim().toLowerCase() || DEFAULT_APP;
}

function defaultAllowedForApp(app) {
  return app === "work-orders-android" || app === "maps-dispatch" || app === "accounting-desktop";
}

function parseAccountingLicenseKeys(env) {
  return String(env.ACCOUNTING_LICENSE_KEYS || "")
    .split(/[,\n]/)
    .map((key) => key.trim())
    .filter(Boolean);
}

function isAccountingLicenseDisabled(env) {
  return String(env.ACCOUNTING_LICENSE_DISABLED || "").trim().toLowerCase() === "true";
}

function accountingLicenseJson(status, message, request, env, expiresAt = null) {
  return json(
    {
      status,
      message,
      expiresAt: expiresAt || env.ACCOUNTING_LICENSE_EXPIRES_AT || "2027-12-31T00:00:00Z",
    },
    200,
    request,
    env
  );
}

function parsePositiveInt(value) {
  const number = Number.parseInt(String(value || "0"), 10);
  return Number.isFinite(number) && number > 0 ? number : 0;
}

async function loadAppState(env, app) {
  const defaultEnabled = String(env.APP_ENABLED || "true").toLowerCase() !== "false";
  const state = await getJson(env.LICENSE_KV, appKey(app), {
    enabled: defaultEnabled,
    default_allowed: defaultAllowedForApp(app),
    message: DEFAULT_DISABLED_MESSAGE,
  });

  return {
    enabled: state.enabled !== false,
    default_allowed: state.default_allowed === true,
    message: state.message || DEFAULT_DISABLED_MESSAGE,
    force_update: state.force_update === true,
    min_supported_version_code: Number(state.min_supported_version_code || 0),
    force_update_message: String(state.force_update_message || "يرجى تحديث التطبيق للمتابعة"),
    force_update_url: String(state.force_update_url || ""),
    password_hash: String(state.password_hash || ""),
    password_updated_at: state.password_updated_at || "",
    updated_at: state.updated_at || "",
  };
}

function publicAppState(state) {
  return {
    enabled: state.enabled !== false,
    default_allowed: state.default_allowed === true,
    message: state.message || DEFAULT_DISABLED_MESSAGE,
    force_update: state.force_update === true,
    min_supported_version_code: Number(state.min_supported_version_code || 0),
    force_update_message: state.force_update_message || "يرجى تحديث التطبيق للمتابعة",
    force_update_url: state.force_update_url || "",
    password_configured: Boolean(state.password_hash),
    password_hash: state.password_hash ? "set" : "",
    password_updated_at: state.password_updated_at || "",
    updated_at: state.updated_at || "",
  };
}

async function listDevices(env, app) {
  const prefix = `device:${app}:`;
  const list = await env.LICENSE_KV.list({ prefix });
  const devices = [];

  for (const key of list.keys) {
    const device = await env.LICENSE_KV.get(key.name, "json");
    if (device) {
      devices.push({
        ...device,
        password_hash: device.password_hash ? "set" : "",
      });
    }
  }

  devices.sort((a, b) => String(b.last_seen_at || "").localeCompare(String(a.last_seen_at || "")));
  return devices;
}

async function listApps(env) {
  const list = await env.LICENSE_KV.list({ prefix: "app:" });
  const apps = (list.keys || [])
    .map((entry) => normalizeApp(entry.name.replace(/^app:/, "")))
    .filter(Boolean);

  if (!apps.length) {
    return DEFAULT_APPS;
  }

  return [...new Set([...DEFAULT_APPS, ...apps])].sort();
}

export async function getDesktopAppStatus(request, env) {
  const url = new URL(request.url);
  const app = normalizeApp(url.searchParams.get("app"));
  const deviceId = String(url.searchParams.get("device_id") || "").trim();
  const version = String(url.searchParams.get("version") || "").trim();
  const versionCode = parsePositiveInt(url.searchParams.get("version_code") || version);
  const submittedPassword = readAppPassword(request, env).value;
  const now = new Date().toISOString();
  const state = await loadAppState(env, app);

  let device = null;
  if (deviceId) {
    const key = deviceKey(app, deviceId);
    device = await getJson(env.LICENSE_KV, key, null);
    if (!device) {
      device = {
        device_id: deviceId,
        app,
        allowed: state.default_allowed === true,
        note: "New device",
        first_seen_at: now,
        last_seen_at: now,
        version,
        version_code: versionCode,
      };
      await putJson(env.LICENSE_KV, key, device);
    } else {
      device.last_seen_at = now;
      device.version = version || device.version || "";
      device.version_code = versionCode || device.version_code || 0;
      await putJson(env.LICENSE_KV, key, device);
    }
  }

  const enabled = state.enabled !== false;
  const allowed = device ? device.allowed === true : state.default_allowed === true;
  const forceUpdate = state.force_update === true
    || (state.min_supported_version_code > 0 && versionCode > 0 && versionCode < state.min_supported_version_code);
  const message = !enabled
    ? state.message || DEFAULT_DISABLED_MESSAGE
    : forceUpdate
      ? state.force_update_message || "يرجى تحديث التطبيق للمتابعة"
      : allowed
        ? "OK"
        : device?.message || DEFAULT_BLOCKED_MESSAGE;

  const devicePasswordHash = String(device?.password_hash || "");
  const requiredPasswordHash = devicePasswordHash || state.password_hash || "";
  const passwordRequired = Boolean(requiredPasswordHash);
  let passwordValid = !passwordRequired;

  if (passwordRequired && submittedPassword) {
    const submittedHash = await sha256Hex(submittedPassword);
    passwordValid = submittedHash === requiredPasswordHash;
  }

  return json(
    {
      enabled,
      allowed,
      app_enabled: enabled,
      device_blocked: !allowed,
      force_update: forceUpdate,
      min_supported_version_code: state.min_supported_version_code,
      force_update_message: state.force_update_message,
      force_update_url: state.force_update_url,
      app,
      device_id: deviceId,
      version,
      message,
      password_required: passwordRequired,
      password_valid: passwordValid,
      password_hash: passwordRequired ? "set" : "",
      password_updated_at: device?.password_updated_at || state.password_updated_at || "",
    },
    200,
    request,
    env
  );
}

export async function getDesktopAdminApps(request, env) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const apps = await listApps(env);
  return json({ apps }, 200, request, env);
}

export async function checkAccountingLicense(request, env) {
  const body = await readJson(request);
  const licenseKey = String(body.licenseKey || body.key || "").trim();
  const deviceId = String(body.deviceId || body.device_id || "").trim();
  const version = String(body.appVersion || body.version || "").trim();
  const app = "accounting-desktop";

  if (isAccountingLicenseDisabled(env)) {
    return accountingLicenseJson(
      "app_disabled",
      env.ACCOUNTING_LICENSE_DISABLED_MESSAGE || "The accounting application has been disabled.",
      request,
      env
    );
  }

  if (!licenseKey) {
    return accountingLicenseJson("invalid", "License key is required.", request, env);
  }

  const allowedKeys = parseAccountingLicenseKeys(env);
  if (allowedKeys.length && !allowedKeys.includes(licenseKey)) {
    return accountingLicenseJson("invalid", "License key is not valid.", request, env);
  }

  if (!deviceId) {
    return accountingLicenseJson("invalid", "Device id is required.", request, env);
  }

  const state = await loadAppState(env, app);
  const key = deviceKey(app, deviceId);
  let device = await getJson(env.LICENSE_KV, key, null);
  const now = new Date().toISOString();

  if (!device) {
    device = {
      device_id: deviceId,
      app,
      allowed: state.default_allowed === true,
      note: "New accounting device",
      first_seen_at: now,
      last_seen_at: now,
      version,
    };
  } else {
    device.last_seen_at = now;
    device.version = version || device.version || "";
  }
  await putJson(env.LICENSE_KV, key, device);

  if (state.enabled === false) {
    return accountingLicenseJson(
      "app_disabled",
      state.message || "The accounting application has been disabled.",
      request,
      env
    );
  }

  if (device.allowed !== true) {
    return accountingLicenseJson(
      "revoked",
      device.message || "This device is not allowed to use the accounting application.",
      request,
      env
    );
  }

  return accountingLicenseJson("active", "License is active.", request, env);
}

export async function getDesktopAdminState(request, env) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const url = new URL(request.url);
  const app = normalizeApp(url.searchParams.get("app"));
  const state = await loadAppState(env, app);
  const devices = await listDevices(env, app);

  return json({ app, state: publicAppState(state), devices }, 200, request, env);
}

export async function updateDesktopAppState(request, env) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeApp(body.app);
  const existing = await loadAppState(env, app);
  const has = (field) => Object.prototype.hasOwnProperty.call(body, field);
  const state = {
    enabled: has("enabled") ? body.enabled === true : existing.enabled !== false,
    default_allowed: has("default_allowed") ? body.default_allowed === true : existing.default_allowed === true,
    message: String(body.message ?? existing.message ?? DEFAULT_DISABLED_MESSAGE),
    force_update: has("force_update") ? body.force_update === true : existing.force_update === true,
    min_supported_version_code: has("min_supported_version_code")
      ? parsePositiveInt(body.min_supported_version_code)
      : existing.min_supported_version_code || 0,
    force_update_message: String(body.force_update_message || existing.force_update_message || "يرجى تحديث التطبيق للمتابعة"),
    force_update_url: String(body.force_update_url || existing.force_update_url || ""),
    password_hash: existing.password_hash || "",
    password_updated_at: existing.password_updated_at || "",
    updated_at: new Date().toISOString(),
  };

  if (Object.prototype.hasOwnProperty.call(body, "password")) {
    const password = String(body.password || "");
    if (password.trim()) {
      state.password_hash = await sha256Hex(password);
      state.password_updated_at = state.updated_at;
    }
  }

  await putJson(env.LICENSE_KV, appKey(app), state);
  return getDesktopAdminState(request, env);
}

export async function updateDesktopDeviceState(request, env) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeApp(body.app);
  const deviceId = String(body.device_id || "").trim();
  if (!deviceId) {
    return json({ message: "device_id is required" }, 400, request, env);
  }

  const key = deviceKey(app, deviceId);
  const existing = await getJson(env.LICENSE_KV, key, {
    device_id: deviceId,
    app,
    first_seen_at: new Date().toISOString(),
  });

  const device = {
    ...existing,
    device_id: deviceId,
    app,
    allowed: body.allowed === true,
    note: String(body.note || existing.note || ""),
    message: String(body.message || existing.message || DEFAULT_BLOCKED_MESSAGE),
    updated_at: new Date().toISOString(),
  };

  await putJson(env.LICENSE_KV, key, device);
  return getDesktopAdminState(request, env);
}

export async function updateDesktopAppPassword(request, env) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeApp(body.app);
  const password = String(body.password || "");
  const existing = await loadAppState(env, app);
  const updatedAt = new Date().toISOString();
  const state = {
    ...existing,
    password_hash: password.trim() ? await sha256Hex(password) : "",
    password_updated_at: password.trim() ? updatedAt : "",
    updated_at: updatedAt,
  };

  await putJson(env.LICENSE_KV, appKey(app), state);
  return getDesktopAdminState(request, env);
}

export async function updateDesktopDevicePassword(request, env) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeApp(body.app);
  const deviceId = String(body.device_id || "").trim();
  const password = String(body.password || "");

  if (!deviceId) {
    return json({ message: "device_id is required" }, 400, request, env);
  }

  const key = deviceKey(app, deviceId);
  const existing = await getJson(env.LICENSE_KV, key, {
    device_id: deviceId,
    app,
    allowed: false,
    first_seen_at: new Date().toISOString(),
  });
  const updatedAt = new Date().toISOString();
  const device = {
    ...existing,
    password_hash: password.trim() ? await sha256Hex(password) : "",
    password_updated_at: password.trim() ? updatedAt : "",
    updated_at: updatedAt,
  };

  await putJson(env.LICENSE_KV, key, device);
  return getDesktopAdminState(request, env);
}

export async function deleteDesktopApp(request, env) {
  if (!(await isAdminRequestAuthorized(request, env))) {
    return json({ message: "Desktop admin token required" }, 403, request, env);
  }

  const body = await readJson(request);
  const app = normalizeApp(body.app);
  const prefix = `device:${app}:`;
  const list = await env.LICENSE_KV.list({ prefix });

  await Promise.all((list.keys || []).map((entry) => env.LICENSE_KV.delete(entry.name)));
  await env.LICENSE_KV.delete(appKey(app));

  return json({ message: "Desktop app deleted", app }, 200, request, env);
}

export function getDesktopAdminPage(request, env) {
  return new Response(desktopAdminHtml(), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      ...buildSecurityHeaders(),
      ...buildCorsHeaders(request, env),
    },
  });
}

function desktopAdminHtml() {
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Program Control</title>
<style>
:root { color-scheme: light; font-family: Tahoma, Arial, sans-serif; }
body { margin: 0; background: #f5f7fb; color: #111827; }
main { max-width: 1120px; margin: 0 auto; padding: 28px; }
h1 { margin: 0 0 18px; font-size: 26px; }
section { background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 18px; margin-bottom: 18px; }
.row { display: flex; gap: 12px; flex-wrap: wrap; align-items: center; }
button { border: 0; border-radius: 6px; padding: 10px 14px; cursor: pointer; font-weight: 700; }
.start { background: #16a34a; color: white; }
.stop { background: #dc2626; color: white; }
.save { background: #2563eb; color: white; }
.muted { color: #6b7280; font-size: 13px; }
input, textarea { border: 1px solid #d1d5db; border-radius: 6px; padding: 10px; min-width: 260px; font-family: inherit; }
table { width: 100%; border-collapse: collapse; background: white; }
th, td { border-bottom: 1px solid #e5e7eb; padding: 10px; text-align: right; vertical-align: top; }
code { direction: ltr; display: inline-block; background: #eef2ff; padding: 3px 6px; border-radius: 4px; }
.ok { color: #15803d; font-weight: 700; }
.bad { color: #b91c1c; font-weight: 700; }
</style>
</head>
<body>
<main>
  <h1>لوحة تحكم البرامج</h1>
  <section>
    <div class="row">
      <label>البرنامج
        <select id="appSelect">
          <option value="zamil-desktop">Zamil Desktop</option>
          <option value="accounting-desktop">Accounting Desktop</option>
          <option value="maps-dispatch">Maps Dispatch</option>
          <option value="work-orders-manager">Work Orders Manager</option>
          <option value="work-orders-android">Work Orders Android</option>
        </select>
      </label>
    </div>
    <p class="muted">الأجهزة تظهر حسب البرنامج المحدد هنا.</p>
    <div class="row">
      <button class="start" id="startBtn">تشغيل البرنامج</button>
      <button class="stop" id="stopBtn">إيقاف البرنامج</button>
      <label><input type="checkbox" id="defaultAllowed"> السماح تلقائيا للأجهزة الجديدة</label>
    </div>
    <p class="muted" id="appState">جار التحميل...</p>
    <div class="row">
      <textarea id="message" rows="2" placeholder="رسالة الإيقاف"></textarea>
      <button class="save" id="saveMessageBtn">حفظ الرسالة</button>
    </div>
    <div class="row">
      <label><input type="checkbox" id="forceUpdate"> إجبار التحديث</label>
      <input id="minVersionCode" type="number" min="0" step="1" placeholder="أقل Version Code مسموح">
      <input id="forceUpdateUrl" type="url" placeholder="رابط التحديث">
    </div>
    <div class="row">
      <textarea id="forceUpdateMessage" rows="2" placeholder="رسالة التحديث الإجباري"></textarea>
      <button class="save" id="saveUpdateBtn">حفظ إعدادات التحديث</button>
    </div>
  </section>
  <section>
    <h2>كلمة مرور البرنامج</h2>
    <p class="muted" id="passwordState">${DEFAULT_PASSWORD_MESSAGE}</p>
    <div class="row">
      <input id="password" type="password" autocomplete="new-password" placeholder="كلمة المرور الجديدة">
      <button class="save" id="savePasswordBtn">تغيير كلمة المرور</button>
    </div>
  </section>
  <section>
    <h2>الأجهزة</h2>
    <table>
      <thead>
        <tr><th>الحالة</th><th>رقم الجهاز</th><th>آخر ظهور</th><th>ملاحظة</th><th>تحكم</th></tr>
      </thead>
      <tbody id="devices"></tbody>
    </table>
  </section>
</main>
<script>
const params = new URLSearchParams(location.search);
const fragment = new URLSearchParams(location.hash.replace(/^#/, ""));
const legacyQueryToken = params.get("token") || "";
const suppliedToken = fragment.get("token") || legacyQueryToken;
if (suppliedToken) sessionStorage.setItem("desktop-admin-token", suppliedToken);
const token = suppliedToken || sessionStorage.getItem("desktop-admin-token") || "";
if (legacyQueryToken || location.hash) {
  params.delete("token");
  history.replaceState(null, "", location.pathname + (params.toString() ? "?" + params : ""));
}
const app = params.get("app") || "zamil-desktop";
let currentState = null;

document.getElementById("appSelect").value = app;
document.getElementById("appSelect").onchange = (event) => {
  const next = new URL(location.href);
  next.searchParams.set("app", event.target.value);
  next.searchParams.delete("token");
  location.href = next.toString();
};

async function api(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: {
      "content-type": "application/json",
      "authorization": "Bearer " + token,
      ...(options.headers || {})
    }
  });
  if (!response.ok) throw new Error(await response.text());
  return response.json();
}

async function loadState() {
  const data = await api("/admin/api/state?app=" + encodeURIComponent(app));
  currentState = data.state;
  document.getElementById("message").value = currentState.message || "";
  document.getElementById("defaultAllowed").checked = currentState.default_allowed === true;
  document.getElementById("forceUpdate").checked = currentState.force_update === true;
  document.getElementById("minVersionCode").value = currentState.min_supported_version_code || "";
  document.getElementById("forceUpdateMessage").value = currentState.force_update_message || "";
  document.getElementById("forceUpdateUrl").value = currentState.force_update_url || "";
  document.getElementById("passwordState").textContent =
    "حالة كلمة المرور: " + (currentState.password_configured ? "مضبوطة من الإدارة" : "غير مضبوطة");
  document.getElementById("appState").innerHTML =
    "حالة البرنامج: " + (currentState.enabled === false ? "<span class='bad'>موقوف</span>" : "<span class='ok'>يعمل</span>");

  const rows = data.devices.map((device) => {
    const allowed = device.allowed === true;
    return "<tr>" +
      "<td>" + (allowed ? "<span class='ok'>مسموح</span>" : "<span class='bad'>محظور</span>") + "</td>" +
      "<td><code>" + device.device_id + "</code></td>" +
      "<td>" + (device.last_seen_at || "-") + "</td>" +
      "<td><input value='" + escapeHtml(device.note || "") + "' data-note='" + device.device_id + "'></td>" +
      "<td><button class='" + (allowed ? "stop" : "start") + "' data-device='" + device.device_id + "' data-allowed='" + (!allowed) + "'>" + (allowed ? "حظر" : "سماح") + "</button></td>" +
    "</tr>";
  }).join("");
  document.getElementById("devices").innerHTML = rows || "<tr><td colspan='5'>لا توجد أجهزة بعد.</td></tr>";
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (char) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  }[char]));
}

async function saveApp(enabled) {
  const payload = {
    app,
    enabled,
    default_allowed: document.getElementById("defaultAllowed").checked,
    message: document.getElementById("message").value,
    force_update: document.getElementById("forceUpdate").checked,
    min_supported_version_code: Number(document.getElementById("minVersionCode").value || 0),
    force_update_message: document.getElementById("forceUpdateMessage").value,
    force_update_url: document.getElementById("forceUpdateUrl").value
  };

  const password = document.getElementById("password").value;
  if (password) {
    payload.password = password;
  }

  await api("/admin/api/app", {
    method: "POST",
    body: JSON.stringify(payload)
  });
  document.getElementById("password").value = "";
  await loadState();
}

document.getElementById("startBtn").onclick = () => saveApp(true);
document.getElementById("stopBtn").onclick = () => saveApp(false);
document.getElementById("saveMessageBtn").onclick = () => saveApp(currentState?.enabled !== false);
document.getElementById("savePasswordBtn").onclick = () => saveApp(currentState?.enabled !== false);
document.getElementById("saveUpdateBtn").onclick = () => saveApp(currentState?.enabled !== false);
document.getElementById("defaultAllowed").onchange = () => saveApp(currentState?.enabled !== false);
document.getElementById("devices").onclick = async (event) => {
  const button = event.target.closest("button[data-device]");
  if (!button) return;
  const deviceId = button.dataset.device;
  const note = document.querySelector("input[data-note='" + CSS.escape(deviceId) + "']")?.value || "";
  await api("/admin/api/device", {
    method: "POST",
    body: JSON.stringify({
      app,
      device_id: deviceId,
      allowed: button.dataset.allowed === "true",
      note
    })
  });
  await loadState();
};

if (!token) {
  document.getElementById("appState").textContent = "أدخل الرمز عبر #token=ADMIN_TOKEN مرة واحدة.";
} else {
  loadState().catch((error) => {
    document.getElementById("appState").textContent = "خطأ: " + error.message;
  });
}
</script>
</body>
</html>`;
}
