import test from "node:test";
import assert from "node:assert/strict";
import { normalizeWhatsAppRecipient } from "../src/services/whatsappService.js";

test("normalizeWhatsAppRecipient converts Saudi local numbers to international digits", () => {
  assert.equal(normalizeWhatsAppRecipient("0501234567"), "966501234567");
  assert.equal(normalizeWhatsAppRecipient("501234567"), "966501234567");
  assert.equal(normalizeWhatsAppRecipient("+966501234567"), "966501234567");
  assert.equal(normalizeWhatsAppRecipient("9660501234567"), "966501234567");
});
