// Test-only: a throwaway self-signed secp256k1 certificate built per run, so no key or certificate
// file is ever stored in the repository.
import { secp256k1 } from "@noble/curves/secp256k1.js";

export const der = (tag, ...parts) => {
  const body = Buffer.concat(parts.map((p) => Buffer.from(p)));
  const len = body.length < 128 ? Buffer.of(body.length) : body.length < 256 ? Buffer.of(0x81, body.length) : Buffer.of(0x82, body.length >> 8, body.length & 255);
  return Buffer.concat([Buffer.of(tag), len, body]);
};
export const oid = (text) => {
  const [a, b, ...rest] = text.split(".").map(Number); const out = [a * 40 + b];
  for (const n of rest) { const s = []; let v = n; do { s.unshift(v & 0x7f); v >>= 7; } while (v); out.push(...s.map((x, i) => (i < s.length - 1 ? x | 0x80 : x))); }
  return der(0x06, Buffer.from(out));
};
const name = (pairs) => der(0x30, ...pairs.map(([o, v]) => der(0x31, der(0x30, oid(o), der(0x0c, Buffer.from(v, "utf8"))))));
export function makeCertificate(secret, commonName = "rentit-unit-test") {
  const pub = secp256k1.getPublicKey(secret, false);
  const alg = der(0x30, oid("1.2.840.10045.4.3.2"));
  const issuer = name([["2.5.4.6", "SA"], ["2.5.4.10", "RentIT Unit Test"], ["2.5.4.3", commonName]]);
  const tbs = der(0x30,
    der(0xa0, der(0x02, Buffer.of(2))), der(0x02, Buffer.of(0x01, 0x23, 0x45)), alg, issuer,
    der(0x30, der(0x17, Buffer.from("261201000000Z")), der(0x17, Buffer.from("271201000000Z"))), issuer,
    der(0x30, der(0x30, oid("1.2.840.10045.2.1"), oid("1.3.132.0.10")), der(0x03, Buffer.of(0), pub)));
  const sig = secp256k1.sign(tbs, secret, { format: "der" });
  return der(0x30, tbs, alg, der(0x03, Buffer.of(0), sig)).toString("base64");
}
