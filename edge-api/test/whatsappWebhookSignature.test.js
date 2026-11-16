import assert from "node:assert/strict";
import test from "node:test";
import { handleWhatsAppWebhookPost } from "../src/whatsappWebhook.js";

// An unsigned webhook must never be processed: without the app secret the Worker
// cannot authenticate Meta, so forged inbound messages/statuses would be persisted.
const post = (body, headers = {}) => new Request("https://api.example.test/api/whatsapp/webhook", {
  method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body),
});
const forged = { object: "whatsapp_business_account", entry: [{ changes: [{ value: { messages: [{ from: "966500000000", id: "wamid.forged", type: "text", text: { body: "forged" } }] } }] }] };

test("webhook POST fails closed when no app secret is configured", async () => {
  let touched = false;
  const env = new Proxy({}, { get(target, key) { if (key === "DB" || key === "SUPABASE_URL") touched = true; return undefined; } });
  const response = await handleWhatsAppWebhookPost(post(forged), env);
  assert.equal(response.status, 503);
  assert.equal(touched, false);
});

test("webhook POST rejects a missing or wrong signature when the secret is configured", async () => {
  const env = { WHATSAPP_APP_SECRET: "synthetic-test-secret" };
  assert.equal((await handleWhatsAppWebhookPost(post(forged), env)).status, 401);
  assert.equal((await handleWhatsAppWebhookPost(post(forged, { "X-Hub-Signature-256": "sha256=00" }), env)).status, 401);
});
