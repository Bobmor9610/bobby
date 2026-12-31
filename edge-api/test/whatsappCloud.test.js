import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWhatsAppRecipient, readWhatsAppSettingsFromEnv, sendCustomerAccessCode } from "../src/services/whatsappService.js";

test("normalizeWhatsAppRecipient converts Saudi local numbers to international digits", () => {
  assert.equal(normalizeWhatsAppRecipient("0501234567"), "966501234567");
  assert.equal(normalizeWhatsAppRecipient("501234567"), "966501234567");
  assert.equal(normalizeWhatsAppRecipient("+966501234567"), "966501234567");
  assert.equal(normalizeWhatsAppRecipient("9660501234567"), "966501234567");
});

const settings = readWhatsAppSettingsFromEnv({
  WHATSAPP_ACCESS_TOKEN: "test-only",
  WHATSAPP_PHONE_NUMBER_ID: "sender",
  WHATSAPP_ACCESS_CODE_TEMPLATE_NAME: "customer_access_ar",
});
const recipient = "+966501234567";
const sampleCode = "012345";

test("customer access uses the configured Arabic copy-code template and returns only the message ID", async () => {
  let sent;
  const result = await sendCustomerAccessCode(settings, recipient, sampleCode, async (_url, request) => {
    sent = JSON.parse(request.body);
    return Response.json({ messages: [{ id: "wamid.test" }], contacts: [{ wa_id: recipient }] });
  });
  const parameters = [{ type: "text", text: sampleCode }];
  assert.equal(sent.to, recipient.slice(1));
  assert.deepEqual(sent.template, {
    name: settings.accessCodeTemplateName,
    language: { code: "ar" },
    components: [
      { type: "body", parameters },
      { type: "button", sub_type: "url", index: "0", parameters },
    ],
  });
  assert.deepEqual(result, { messageId: "wamid.test" });
});

test("customer access rejects incomplete settings and invalid inputs before sending", async () => {
  let attempts = 0;
  const fetchImpl = async () => { attempts++; };
  await assert.rejects(sendCustomerAccessCode({ ...settings, accessCodeTemplateName: "" }, recipient, sampleCode, fetchImpl), /not configured/);
  await assert.rejects(sendCustomerAccessCode(settings, "invalid", sampleCode, fetchImpl), /international/);
  await assert.rejects(sendCustomerAccessCode(settings, recipient, "12345", fetchImpl), /six-digit/);
  assert.equal(attempts, 0);
});

test("customer access suppresses provider details and requires a message ID", async () => {
  for (const fetchImpl of [
    async () => Response.json({ error: { message: sampleCode } }, { status: 400 }),
    async () => { throw new Error(sampleCode); },
    async () => Response.json({ messages: [] }),
  ]) {
    await assert.rejects(sendCustomerAccessCode(settings, recipient, sampleCode, fetchImpl), (error) => {
      assert.equal(error.message, "WhatsApp access code submission could not be confirmed.");
      assert.equal(error.payload, undefined);
      return true;
    });
  }
});
