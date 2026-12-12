import { test } from "node:test";
import assert from "node:assert/strict";
import { secp256k1 } from "@noble/curves/secp256k1.js";

import { loadSigningCredentials } from "../src/services/einvoice/signingCredentials.js";
import { invoiceHash } from "../src/services/einvoice/signInvoice.js";
import { sampleDocumentXml } from "../scripts/einvoice-local-sample.mjs";
import { der, makeCertificate, oid } from "./helpers/einvoiceTestCertificate.js";

const secret = secp256k1.utils.randomSecretKey();
const pem = `-----BEGIN EC PRIVATE KEY-----\n${der(0x30, der(0x02, Buffer.of(1)), der(0x04, secret), der(0xa0, oid("1.3.132.0.10"))).toString("base64")}\n-----END EC PRIVATE KEY-----\n`;
const certificate = makeCertificate(secret);
const keyHex = Buffer.from(secret).toString("hex");
const staging = { ENVIRONMENT: "staging", ZATCA_ENVIRONMENT: "simulation", ZATCA_CSID_PRIVATE_KEY: pem, ZATCA_CSID_CERTIFICATE: certificate };

test("loads the CSID from the Worker env and signs without exposing the key", () => {
  const creds = loadSigningCredentials(staging);
  assert.equal(creds.environment, "simulation");
  assert.equal(creds.certificateSerial, "74565");
  const r = creds.sign(sampleDocumentXml(0, { issueDate: "2026-12-12", issueTime: "10:15:00" }), "2026-12-12T10:15:05");
  assert.equal(invoiceHash(r.xml), r.invoiceHash);
  const visible = JSON.stringify(creds) + Object.keys(creds).join(",") + String(Object.values(creds));
  assert.doesNotMatch(visible, new RegExp(keyHex));
  assert.doesNotMatch(visible, /PRIVATE KEY/);
  assert.ok(Object.isFrozen(creds));
});

test("missing or unknown configuration is refused with a code, not a value", () => {
  for (const [patch, detail] of [[{ ZATCA_ENVIRONMENT: undefined }, "ZATCA_ENVIRONMENT"], [{ ZATCA_ENVIRONMENT: "core" }, "ZATCA_ENVIRONMENT"],
    [{ ZATCA_CSID_PRIVATE_KEY: "" }, "ZATCA_CSID_PRIVATE_KEY"], [{ ZATCA_CSID_CERTIFICATE: undefined }, "ZATCA_CSID_CERTIFICATE"]]) {
    assert.throws(() => loadSigningCredentials({ ...staging, ...patch }), (e) => e.code === "EINV_SIGNING_NOT_CONFIGURED" && e.message.includes(detail));
  }
});

test("a Production CSID is refused outside Production, and Production refuses a test CSID", () => {
  for (const ENVIRONMENT of ["staging", "local", "development"]) {
    assert.throws(() => loadSigningCredentials({ ...staging, ENVIRONMENT, ZATCA_ENVIRONMENT: "production" }), { code: "EINV_SIGNING_ENVIRONMENT_MISMATCH" });
  }
  for (const ZATCA_ENVIRONMENT of ["sandbox", "simulation"]) {
    assert.throws(() => loadSigningCredentials({ ...staging, ENVIRONMENT: undefined, ZATCA_ENVIRONMENT }), { code: "EINV_SIGNING_ENVIRONMENT_MISMATCH" });
  }
  assert.equal(loadSigningCredentials({ ...staging, ENVIRONMENT: undefined, ZATCA_ENVIRONMENT: "production" }).environment, "production");
});

test("a key that does not belong to the certificate fails at load, and errors never carry the key", () => {
  const other = secp256k1.utils.randomSecretKey();
  assert.throws(() => loadSigningCredentials({ ...staging, ZATCA_CSID_CERTIFICATE: makeCertificate(other) }), { code: "EINV_KEY_CERT_MISMATCH" });
  try { loadSigningCredentials({ ...staging, ZATCA_CSID_PRIVATE_KEY: `${pem}garbage!` }); assert.fail("expected refusal"); }
  catch (e) { assert.equal(e.code, "EINV_SIGN_INPUT_INVALID"); assert.doesNotMatch(e.message, new RegExp(keyHex)); assert.doesNotMatch(e.message, /BEGIN/); }
});
