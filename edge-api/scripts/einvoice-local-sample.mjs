#!/usr/bin/env node
// Writes the unsigned simplified prepayment invoice (386) for the three-line review example, using
// test data only (no customer data). Local stage 1; see docs/einvoice/README.md.
// Usage: node scripts/einvoice-local-sample.mjs <index 0-3> <output.xml> <pih|-> <issue|-> [386-issue]
import { writeFileSync } from "node:fs";
import { planIndividualDocuments } from "../src/services/einvoice/documentPlan.js";
import { buildSimplifiedInvoiceXml } from "../src/services/einvoice/ublInvoice.js";

export const SAMPLE_SELLER = Object.freeze({
  // Owner-provided supplier data (2026-12-12); must be matched to the registration documents before production.
  legalNameAr: "شركة التركيب المحترف السريع",
  vatNumber: "313011062100003",
  crNumber: "7050108765",
  address: { buildingNumber: "4068", street: "اللؤلؤ", district: "الغدير", city: "القطيف", postalCode: "32451", additionalNumber: "6949" },
});

export const SAMPLE_REQUEST = Object.freeze({
  requestNumber: "AWR-2026-000123",
  vatRate: "0.15",
  paidAmount: "488.75",
  lines: [
    { lineNo: 1, label: "بند مكتمل (اختبار)", unit: "قطعة", orderedQuantity: "2", unitPrice: "100.00", state: "completed" },
    { lineNo: 2, label: "بند ملغى (اختبار)", unit: "قطعة", orderedQuantity: "1", unitPrice: "150.00", discount: "15.00", state: "canceled" },
    { lineNo: 3, label: "بند جزئي (اختبار)", unit: "متر", orderedQuantity: "10", unitPrice: "10.00", discount: "10.00", state: "partial_pending", executedQuantity: "7" },
  ],
});

// SHA-256 of "0", base64: the initial previous-invoice hash in the ZATCA SDK (Data/PIH/pih.txt).
export const INITIAL_PIH = "NWZlY2ViNjZmZmM4NmYzOGQ5NTI3ODZjNmQ2OTZjNzljMmRiYzIzOWRkNGU5MWI0NjcyOWQ3M2EyN2ZiNTdlOQ==";

// The settled scenario (customer accepted line 3): 386, 381 (line 2), 381 (line 3), 388.
// Line 3 is partial_accepted; the 386 is the same as before acceptance (same lines and amounts).
export const SAMPLE_SETTLED_REQUEST = Object.freeze({ ...SAMPLE_REQUEST, lines: SAMPLE_REQUEST.lines.map((l) => (l.lineNo === 3 ? { ...l, state: "partial_accepted" } : l)) });
const UUIDS = ["3cf5ee18-ee25-44ea-a444-2c37ba7f28be", "b1f0c0de-4f43-4a41-9a3e-2f1f7e3a9c01", "c2e1d1ef-5a54-4b52-8b4f-3a2a8f4bad12", "d3f2e2f0-6b65-4c63-9c50-4b3b9a5cbe23"];
const NUMBERS = ["INV-2026-000001", "CRN-2026-000001", "CRN-2026-000002", "INV-2026-000002"];
export const SAMPLE_PREPAYMENT_REF = Object.freeze({ number: NUMBERS[0], uuid: UUIDS[0], issueDate: "2026-12-12", issueTime: "10:15:00" });

export function sampleDocumentXml(index, { issueDate, issueTime, pih = INITIAL_PIH, original = SAMPLE_PREPAYMENT_REF } = {}) {
  const plan = planIndividualDocuments(SAMPLE_SETTLED_REQUEST);
  const document = plan.documents[index];
  if (!document) throw new Error(`no document ${index}`);
  return buildSimplifiedInvoiceXml({
    document, seller: SAMPLE_SELLER, invoiceNumber: NUMBERS[index], uuid: UUIDS[index],
    issueDate, issueTime, icv: index + 1, pih, vatPercent: "15.00",
    original: index === 0 ? undefined : original, supplyDate: issueDate,
  });
}

export const sampleXml = (options) => sampleDocumentXml(0, options);

if (import.meta.url === `file://${process.argv[1]}`) {
  // Usage: einvoice-local-sample.mjs <index 0-3> <output.xml> <pih|-> <issue YYYY-MM-DDTHH:MM:SS|-> [386 issue YYYY-MM-DDTHH:MM:SS]
  const [index, out, pihArg, issueArg, refArg] = process.argv.slice(2);
  if (!out) { console.error("usage: einvoice-local-sample.mjs <index 0-3> <output.xml> <pih|-> <issue|-> [386-issue]"); process.exit(2); }
  const riyadhNow = new Date(Date.now() + 3 * 3600 * 1000).toISOString().slice(0, 19); // UTC+3 wall clock
  const issue = issueArg && issueArg !== "-" ? issueArg : riyadhNow;
  const original = refArg ? { ...SAMPLE_PREPAYMENT_REF, issueDate: refArg.slice(0, 10), issueTime: refArg.slice(11, 19) } : SAMPLE_PREPAYMENT_REF;
  writeFileSync(out, sampleDocumentXml(Number(index), {
    issueDate: issue.slice(0, 10), issueTime: issue.slice(11, 19), pih: pihArg && pihArg !== "-" ? pihArg : INITIAL_PIH, original,
  }));
  console.log(out);
}
