import { test } from "node:test";
import assert from "node:assert/strict";
import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex } from "@noble/hashes/utils.js";

import { canonicalInvoiceForHash, invoiceHash, parseCertificate, parsePrivateKey, signSimplifiedInvoice } from "../src/services/einvoice/signInvoice.js";
import { sampleDocumentXml } from "../scripts/einvoice-local-sample.mjs";

const fixed = { issueDate: "2026-12-12", issueTime: "10:15:00" };

// ---- a throwaway self-signed secp256k1 certificate, built per run (no key ever stored in the repo) ----
const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const len = body.length < 128 ? Buffer.of(body.length) : body.length < 256 ? Buffer.of(0x81, body.length) : Buffer.of(0x82, body.length >> 8, body.length & 255);
  return Buffer.concat([Buffer.of(tag), len, body]);
};
const oid = (text) => {
  const [a, b, ...rest] = text.split(".").map(Number); const out = [a * 40 + b];
  for (const n of rest) { const s = []; let v = n; do { s.unshift(v & 0x7f); v >>= 7; } while (v); out.push(...s.map((x, i) => (i < s.length - 1 ? x | 0x80 : x))); }
  return der(0x06, Buffer.from(out));
};
const name = (pairs) => der(0x30, ...pairs.map(([o, v]) => der(0x31, der(0x30, oid(o), der(0x0c, Buffer.from(v, "utf8"))))));
function makeCertificate(secret) {
  const pub = secp256k1.getPublicKey(secret, false);
  const alg = der(0x30, oid("1.2.840.10045.4.3.2"));
  const issuer = name([["2.5.4.6", "SA"], ["2.5.4.10", "RentIT Unit Test"], ["2.5.4.3", "rentit-unit-test"]]);
  const tbs = der(0x30,
    der(0xa0, der(0x02, Buffer.of(2))), der(0x02, Buffer.of(0x01, 0x23, 0x45)), alg, issuer,
    der(0x30, der(0x17, Buffer.from("261201000000Z")), der(0x17, Buffer.from("271201000000Z"))), issuer,
    der(0x30, der(0x30, oid("1.2.840.10045.2.1"), oid("1.3.132.0.10")), der(0x03, Buffer.of(0), pub)));
  const sig = secp256k1.sign(tbs, secret, { format: "der" });
  return der(0x30, tbs, alg, der(0x03, Buffer.of(0), sig)).toString("base64");
}
const secret = secp256k1.utils.randomSecretKey();
const certificate = makeCertificate(secret);
const sign = (xml, extra = {}) => signSimplifiedInvoice({ xml, privateKey: secret, certificate, signingTime: "2026-12-12T10:15:05", ...extra });

const qrFields = (qr) => {
  const b = Buffer.from(qr, "base64"); const out = {};
  for (let i = 0; i < b.length;) { out[b[i]] = b.subarray(i + 2, i + 2 + b[i + 1]); i += 2 + b[i + 1]; }
  return out;
};

test("invoice hash matches the ZATCA SDK for the sample 386 (known answer, checked with fatoora -generateHash)", () => {
  assert.equal(invoiceHash(sampleDocumentXml(0, fixed)), "DIKhf/BEieFyULhj8CrLAQgjajVwcbUzq5pOf8+q7Nw=");
});

test("signing: the signature verifies over the hash, the QR carries tags 1-9, and the hash survives insertion", () => {
  for (const index of [0, 1, 2, 3]) {
    const xml = sampleDocumentXml(index, fixed);
    const r = sign(xml);
    assert.equal(invoiceHash(r.xml), r.invoiceHash);
    assert.ok(secp256k1.verify(Buffer.from(r.signature, "base64"), Buffer.from(r.invoiceHash, "base64"), secp256k1.getPublicKey(secret, false), { format: "der" }));
    const q = qrFields(r.qr);
    assert.deepEqual(Object.keys(q).map(Number), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
    assert.equal(q[1].toString(), "شركة التركيب المحترف السريع");
    assert.equal(q[2].toString(), "313011062100003");
    assert.equal(q[3].toString(), "2026-12-12T10:15:00");
    assert.equal(q[4].toString(), index === 3 ? "0.00" : r.xml.match(/<cbc:PayableAmount currencyID="SAR">([^<]+)/)[1]); // BT-115
    assert.equal(q[6].toString(), r.invoiceHash);
    assert.equal(q[7].toString(), r.signature);
    assert.equal(q[8].toString("hex"), bytesToHex(parseCertificate(certificate).publicKeyInfo));
    assert.match(r.xml, /<ds:X509IssuerName>CN=rentit-unit-test, O=RentIT Unit Test, C=SA<\/ds:X509IssuerName>/);
    assert.match(r.xml, /<ds:X509SerialNumber>74565<\/ds:X509SerialNumber>/); // 0x012345
  }
});

test("signing is deterministic (RFC 6979) for the same input", () => {
  const xml = sampleDocumentXml(0, fixed);
  assert.equal(sign(xml).xml, sign(xml).xml);
});

test("digests follow the SDK recipe: certificate and signed properties are base64(hex(sha256))", () => {
  const r = sign(sampleDocumentXml(0, fixed));
  const hexB64 = (s) => Buffer.from(bytesToHex(sha256(Buffer.from(s, "utf8")))).toString("base64");
  const certDigest = r.xml.match(/<xades:CertDigest>[\s\S]*?<ds:DigestValue>([^<]+)/)[1];
  assert.equal(certDigest, hexB64(certificate));
  const props = r.xml.match(/<xades:SignedProperties[\s\S]*?<\/xades:SignedProperties>/)[0]
    .replace("<xades:SignedProperties ", '<xades:SignedProperties xmlns:xades="http://uri.etsi.org/01903/v1.3.2#" ')
    .replace(/<ds:(\w+)([ >])/g, '<ds:$1 xmlns:ds="http://www.w3.org/2000/09/xmldsig#"$2');
  const refDigest = r.xml.match(/URI="#xadesSignedProperties">[\s\S]*?<ds:DigestValue>([^<]+)/)[1];
  assert.equal(refDigest, hexB64(props));
});

test("tampering after signing changes the hash", () => {
  const r = sign(sampleDocumentXml(0, fixed));
  assert.notEqual(invoiceHash(r.xml.replace("488.75", "488.76")), r.invoiceHash);
});

test("refuses what it cannot sign correctly", () => {
  const xml = sampleDocumentXml(0, fixed);
  const other = secp256k1.utils.randomSecretKey();
  assert.throws(() => sign(xml, { privateKey: other }), { code: "EINV_KEY_CERT_MISMATCH" });
  assert.throws(() => sign(sign(xml).xml), { code: "EINV_ALREADY_SIGNED" });
  assert.throws(() => sign(xml, { signingTime: "2026-12-12 10:15" }), { code: "EINV_SIGN_INPUT_INVALID" });
  assert.throws(() => sign(xml.replace("<cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>", "<cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode><cbc:X/>")), { code: "EINV_XML_NOT_CANONICAL" });
  assert.throws(() => canonicalInvoiceForHash(xml.replace('schemeAgencyID="6" schemeID="UN/ECE 5305"', 'schemeID="UN/ECE 5305" schemeAgencyID="6"')), { code: "EINV_XML_NOT_CANONICAL" });
  assert.throws(() => sign(xml.replace(/<cac:Signature>[\s\S]*?<\/cac:Signature>/, "")), { code: "EINV_XML_NOT_CANONICAL" });
  assert.throws(() => parsePrivateKey("not a key"), { code: "EINV_SIGN_INPUT_INVALID" });
});

test("accepts a SEC1 PEM private key", () => {
  // SEC1 ECPrivateKey: SEQUENCE { INTEGER 1, OCTET STRING key, [0] OID secp256k1 }
  const sec1 = der(0x30, der(0x02, Buffer.of(1)), der(0x04, secret), der(0xa0, oid("1.3.132.0.10")));
  const pem = `-----BEGIN EC PRIVATE KEY-----\n${sec1.toString("base64")}\n-----END EC PRIVATE KEY-----\n`;
  assert.equal(bytesToHex(parsePrivateKey(pem)), bytesToHex(secret));
});
