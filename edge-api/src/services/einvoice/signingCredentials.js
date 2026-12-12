// E-invoicing key custody (owner decision 2026-12-12: keep the CSID private key as a Cloudflare
// Worker secret). Reads the key and certificate from the Worker environment, checks they belong
// together and to the right ZATCA environment, and returns a signer that never exposes the key.
// Not wired to any route. No secret is set by this code: each environment's secrets are added by
// `wrangler secret put` only with the owner's approval for that exact action (docs/einvoice/README.md).
//
//   ZATCA_CSID_PRIVATE_KEY  secret  secp256k1 key (SEC1 "EC PRIVATE KEY" or PKCS#8 PEM/base64)
//   ZATCA_CSID_CERTIFICATE  secret  the CSID certificate issued for that key (base64 or PEM)
//   ZATCA_ENVIRONMENT       var     "sandbox" | "simulation" | "production"

import { assertKeyMatchesCertificate, parseCertificate, parsePrivateKey, signSimplifiedInvoice } from "./signInvoice.js";

const fail = (code, detail) => { throw Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code }); };

export const ZATCA_ENVIRONMENTS = Object.freeze(["sandbox", "simulation", "production"]);

/** "production" only for the Production Worker, which has no ENVIRONMENT var (as supabaseTargetGuard). */
function workerMode(env) {
  const mode = String(env.ENVIRONMENT || "").trim().toLowerCase();
  return mode === "" || mode === "production" ? "production" : mode;
}

/**
 * @param {object} env  the Worker env
 * @returns {{ environment, certificateSerial, issuerName, sign(xml, signingTime) }} frozen; no key inside
 */
export function loadSigningCredentials(env = {}) {
  const environment = String(env.ZATCA_ENVIRONMENT || "").trim().toLowerCase();
  if (!ZATCA_ENVIRONMENTS.includes(environment)) fail("EINV_SIGNING_NOT_CONFIGURED", "ZATCA_ENVIRONMENT");
  if (!env.ZATCA_CSID_PRIVATE_KEY) fail("EINV_SIGNING_NOT_CONFIGURED", "ZATCA_CSID_PRIVATE_KEY");
  if (!env.ZATCA_CSID_CERTIFICATE) fail("EINV_SIGNING_NOT_CONFIGURED", "ZATCA_CSID_CERTIFICATE");

  const mode = workerMode(env);
  // A Production CSID signs real tax documents: never outside the Production Worker, and the
  // Production Worker never signs with a sandbox or simulation CSID.
  if (environment === "production" && mode !== "production") fail("EINV_SIGNING_ENVIRONMENT_MISMATCH", `production CSID in ${mode}`);
  if (environment !== "production" && mode === "production") fail("EINV_SIGNING_ENVIRONMENT_MISMATCH", `${environment} CSID in production`);

  // Parse errors carry codes only, never key material.
  const secret = parsePrivateKey(env.ZATCA_CSID_PRIVATE_KEY);
  const certificate = String(env.ZATCA_CSID_CERTIFICATE);
  const cert = parseCertificate(certificate);
  assertKeyMatchesCertificate(secret, cert); // fail at load, not at the first invoice

  const info = { environment, certificateSerial: cert.serialNumber, issuerName: cert.issuerName };
  return Object.freeze({
    ...info,
    sign: (xml, signingTime) => signSimplifiedInvoice({ xml, privateKey: secret, certificate, signingTime }),
    toJSON: () => info,
  });
}
