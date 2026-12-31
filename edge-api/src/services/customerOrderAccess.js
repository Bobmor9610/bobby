import { getDatabase } from "../db/index.js";
import { json } from "../modules/responseHelpers.js";
import { getAllowedOrigins } from "../modules/securityGateway.js";
import { isWhatsAppCloudConfigured, readWhatsAppSettingsFromEnv, sendCustomerAccessCode } from "./whatsappService.js";

const encoder = new TextEncoder();
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const tokenFormat = /^[0-9a-f]{64}$/;
const cookieName = "__Host-customer-order";
const hex = bytes => Array.from(new Uint8Array(bytes), n => n.toString(16).padStart(2, "0")).join("");
const digest = async value => hex(await crypto.subtle.digest("SHA-256", encoder.encode(value)));

function generateCode() {
  const sample = new Uint32Array(1);
  do { crypto.getRandomValues(sample); } while (sample[0] >= 4294000000);
  return String(sample[0] % 1000000).padStart(6, "0");
}

async function codeDigest(secret, id, code) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return hex(await crypto.subtle.sign("HMAC", key, encoder.encode(id + ":" + code)));
}

async function smallJson(request) {
  if (request.headers.get("content-type")?.split(";")[0].trim() !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder();
  let size = 0;
  let text = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > 1024) { await reader.cancel(); return null; }
      text += decoder.decode(value, { stream: true });
    }
    return JSON.parse(text + decoder.decode());
  } catch { return null; }
}

export function createCustomerOrderAccess({ database = getDatabase, send = sendCustomerAccessCode } = {}) {
  return async function handle(action, request, env) {
    const reply = (data, status, headers = {}) => json(data, status, request, env, { "Cache-Control": "no-store", ...headers });
    if (env.CUSTOMER_ORDER_ACCESS_ENABLED !== "true") return reply({}, 404);
    const secret = env.CUSTOMER_ORDER_ACCESS_SECRET;
    if (typeof secret !== "string" || secret.length < 32) return reply({}, 503);
    const rpc = async (name, body) => (await database(env).requestRpc(name, body)).body;
    try {
      if (action === "session") {
        const cookie = (request.headers.get("cookie") || "").split(";").map(v => v.trim()).find(v => v.startsWith(cookieName + "="));
        const token = cookie?.slice(cookieName.length + 1) || "";
        if (!tokenFormat.test(token)) return reply({}, 401);
        const reference = await rpc("read_customer_order_session", { p_session: await digest(token) });
        return reference ? reply({ reference }, 200) : reply({}, 401);
      }
      if (!getAllowedOrigins(env).includes(request.headers.get("origin"))) return reply({}, 403);
      const body = await smallJson(request);
      if (action === "start") {
        if (typeof body?.link !== "string" || !tokenFormat.test(body.link)) return reply({}, 400);
        const settings = readWhatsAppSettingsFromEnv(env);
        if (!isWhatsAppCloudConfigured(settings) || !settings.accessCodeTemplateName) return reply({}, 503);
        const id = crypto.randomUUID();
        const code = generateCode();
        const recipient = await rpc("start_customer_order_challenge", {
          p_link: await digest(body.link), p_id: id, p_digest: await codeDigest(secret, id, code),
        });
        if (recipient) {
          try { await send(settings, recipient, code); }
          catch { console.warn("customer_order_code_delivery_unconfirmed"); }
        }
        return reply({ challengeId: id }, 202);
      }
      if (typeof body?.challengeId !== "string" || !uuid.test(body.challengeId) ||
          typeof body?.code !== "string" || !/^\d{6}$/.test(body.code)) return reply({}, 400);
      const token = hex(crypto.getRandomValues(new Uint8Array(32)));
      const ok = await rpc("verify_customer_order_challenge", {
        p_id: body.challengeId, p_digest: await codeDigest(secret, body.challengeId, body.code), p_session: await digest(token),
      });
      return ok === true ? reply({ verified: true }, 200, {
        "Set-Cookie": cookieName + "=" + token + "; Path=/; Max-Age=900; HttpOnly; Secure; SameSite=Strict",
      }) : reply({}, 401);
    } catch { return reply({}, 503); }
  };
}

export function createCustomerLinkManagement({ requireRoles, database = getDatabase }) {
  return async function manage(action, request, params, env) {
    const reply = (data, status) => json(data, status, request, env, { "Cache-Control": "no-store" });
    if (env.CUSTOMER_ORDER_ACCESS_ENABLED !== "true") return reply({}, 404);
    const roles = ["admin", "customer_service"];
    const actor = await requireRoles(request, env, roles);
    if (!actor || !roles.includes(actor.role)) return reply({}, 403);
    const orderId = Number(params.id);
    if (!Number.isSafeInteger(orderId) || orderId < 1) return reply({}, 400);
    let body;
    if (action !== "read") {
      if (!getAllowedOrigins(env).includes(request.headers.get("origin"))) return reply({}, 403);
      body = await smallJson(request);
      if (typeof body?.revision !== "string" || !uuid.test(body.revision)) return reply({}, 400);
      if (action === "issue" && (body?.confirmed !== true || typeof body.customerName !== "string" ||
          typeof body.recipient !== "string" || !/^\+[1-9]\d{7,14}$/.test(body.recipient))) return reply({}, 400);
      if (action === "revoke" && (typeof body?.version !== "string" || !uuid.test(body.version))) return reply({}, 400);
    }
    const token = action === "issue" ? hex(crypto.getRandomValues(new Uint8Array(32))) : null;
    try {
      const { body: result } = await database(env).requestRpc("manage_customer_order_link", {
        p_actor: Number(actor.sub || actor.id), p_role: actor.role, p_order: orderId, p_action: action,
        p_revision: body?.revision || null, p_version: action === "revoke" ? body.version : null, p_recipient: body?.recipient || null,
        p_name: body?.customerName ?? null, p_digest: token ? await digest(token) : null,
      });
      return reply(token ? { ...result, path: "/customer/access#" + token } : result, token ? 201 : 200);
    } catch (error) {
      return reply({}, ({ PT404: 404, PT409: 409, "42501": 403 })[error.code] || 503);
    }
  };
}
