import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { normalizeOtpCode } from "../src/services/otpCode.js";

describe("OTP digit normalization", () => {
  it("normalizes Arabic-Indic and Eastern Arabic-Indic digits to ASCII", () => {
    assert.equal(normalizeOtpCode("١٢٣٤٥٦"), "123456");
    assert.equal(normalizeOtpCode("۱۲۳۴۵۶"), "123456");
    assert.equal(normalizeOtpCode("1٢۳4٥۶"), "123456");
  });

  it("removes whitespace without accepting other characters", () => {
    assert.equal(normalizeOtpCode(" ١٢ ۳۴ 56 "), "123456");
    assert.doesNotMatch(normalizeOtpCode("١٢a٤"), /^\d{4,8}$/);
    assert.doesNotMatch(normalizeOtpCode("１２３４"), /^\d{4,8}$/);
  });
});
