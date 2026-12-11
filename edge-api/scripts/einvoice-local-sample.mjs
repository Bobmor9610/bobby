#!/usr/bin/env node
// Writes the unsigned simplified prepayment invoice (386) for the three-line review example, using
// test data only (no customer data). Local stage 1; see docs/einvoice/README.md.
// Usage: node scripts/einvoice-local-sample.mjs <output.xml> [pih-base64]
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

export function sampleXml({ issueDate, issueTime, pih = INITIAL_PIH } = {}) {
  const plan = planIndividualDocuments(SAMPLE_REQUEST);
  return buildSimplifiedInvoiceXml({
    document: plan.documents[0], seller: SAMPLE_SELLER,
    invoiceNumber: "INV-2026-000001", uuid: "3cf5ee18-ee25-44ea-a444-2c37ba7f28be",
    issueDate, issueTime, icv: 1, pih, vatPercent: "15.00",
  });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = process.argv[2];
  if (!out) { console.error("usage: einvoice-local-sample.mjs <output.xml> [pih]"); process.exit(2); }
  const now = new Date(Date.now() + 3 * 3600 * 1000).toISOString(); // Riyadh wall clock (UTC+3)
  writeFileSync(out, sampleXml({ issueDate: now.slice(0, 10), issueTime: now.slice(11, 19), pih: process.argv[3] || INITIAL_PIH }));
  console.log(out);
}
