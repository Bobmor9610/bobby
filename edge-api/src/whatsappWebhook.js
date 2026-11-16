function timingSafeEqual(left = "", right = "") {
  const a = String(left);
  const b = String(right);
  if (a.length !== b.length) {
    return false;
  }
  let mismatch = 0;
  for (let index = 0; index < a.length; index += 1) {
    mismatch |= a.charCodeAt(index) ^ b.charCodeAt(index);
  }
  return mismatch === 0;
}

async function sha256Hex(value = "") {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(value)));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function verifyWhatsAppSignature(rawBody = "", signatureHeader = "", appSecret = "") {
  const secret = String(appSecret || "").trim();
  // Without the app secret Meta cannot be authenticated; never treat that as valid.
  if (!secret) {
    return false;
  }

  const header = String(signatureHeader || "").trim();
  if (!header.startsWith("sha256=")) {
    return false;
  }

  const provided = header.slice("sha256=".length);
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(String(rawBody)));
  const expected = [...new Uint8Array(signature)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
  return timingSafeEqual(expected, provided);
}

import { isWhatsAppCloudConfigured, persistWhatsAppWebhookPayload, readWhatsAppSettingsFromEnv } from "./services/whatsappService.js";

async function processWhatsAppWebhookPayload(env, payload = {}) {
  const report = await persistWhatsAppWebhookPayload(env, payload);
  if (report.incomingCount || report.statusCount) {
    console.log("WhatsApp webhook processed", report);
  }
  return report;
}

export function isWhatsAppWebhookPath(path = "") {
  return String(path || "").trim() === "/api/whatsapp/webhook";
}

export async function handleWhatsAppWebhookGet(request, url, env) {
  const mode = String(url.searchParams.get("hub.mode") || "").trim();
  const verifyToken = String(url.searchParams.get("hub.verify_token") || "").trim();
  const challenge = String(url.searchParams.get("hub.challenge") || "").trim();
  const expectedToken = String(env.WHATSAPP_VERIFY_TOKEN || "").trim();

  if (!expectedToken) {
    return new Response("WhatsApp verify token is not configured.", { status: 503 });
  }

  if (mode === "subscribe" && verifyToken === expectedToken && challenge) {
    return new Response(challenge, {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
      },
    });
  }

  return new Response("Forbidden", { status: 403 });
}

export async function handleWhatsAppWebhookPost(request, env) {
  if (!readWhatsAppSettingsFromEnv(env).appSecret) {
    console.error("WhatsApp webhook rejected: WHATSAPP_APP_SECRET is not configured");
    return new Response("Webhook signing is not configured", { status: 503, headers: { "Cache-Control": "no-store" } });
  }
  const rawBody = await request.text();
  const signatureValid = await verifyWhatsAppSignature(
    rawBody,
    request.headers.get("X-Hub-Signature-256") || request.headers.get("x-hub-signature-256") || "",
    readWhatsAppSettingsFromEnv(env).appSecret
  );

  if (!signatureValid) {
    return new Response("Invalid signature", { status: 401 });
  }

  let payload = {};
  try {
    payload = rawBody ? JSON.parse(rawBody) : {};
  } catch {
    return new Response("Invalid JSON", { status: 400 });
  }

  try {
    await processWhatsAppWebhookPayload(env, payload);
  } catch (error) {
    if ([403, 503].includes(error?.statusCode)) {
      return new Response(error.message, { status: error.statusCode, headers: { "Cache-Control": "no-store" } });
    }
    throw error;
  }

  return new Response("EVENT_RECEIVED", {
    status: 200,
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}

export async function getWhatsAppWebhookStatus(request, env) {
  const settings = readWhatsAppSettingsFromEnv(env);
  return {
    configured: Boolean(settings.verifyToken),
    cloudApiConfigured: isWhatsAppCloudConfigured(settings),
    signatureChecks: Boolean(settings.appSecret),
    phoneNumberId: settings.phoneNumberId || null,
    graphVersion: settings.graphVersion,
    defaultTemplateName: settings.defaultTemplateName,
    webhookPath: "/api/whatsapp/webhook",
    verifyFingerprint: settings.verifyToken ? await sha256Hex(settings.verifyToken) : null,
  };
}
