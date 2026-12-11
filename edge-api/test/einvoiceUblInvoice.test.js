import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { planIndividualDocuments } from "../src/services/einvoice/documentPlan.js";
import { buildSimplifiedInvoiceXml } from "../src/services/einvoice/ublInvoice.js";
import { INITIAL_PIH, SAMPLE_REQUEST, SAMPLE_SELLER, sampleXml } from "../scripts/einvoice-local-sample.mjs";

const fixed = { issueDate: "2026-12-12", issueTime: "10:15:00" };
const tag = (xml, name) => [...xml.matchAll(new RegExp(`<cbc:${name}[^>]*>([^<]*)</cbc:${name}>`, "g"))].map((m) => m[1]);

test("386 sample carries the simplified prepayment type, totals and the seller's structured address", () => {
  const xml = sampleXml(fixed);
  assert.match(xml, /<cbc:InvoiceTypeCode name="0200000">386<\/cbc:InvoiceTypeCode>/);
  assert.match(xml, /<cbc:ProfileID>reporting:1.0<\/cbc:ProfileID>/);
  assert.deepEqual(tag(xml, "TaxInclusiveAmount"), ["488.75"]);
  assert.deepEqual(tag(xml, "PayableAmount"), ["488.75"]);
  assert.deepEqual(tag(xml, "TaxableAmount"), ["425.00"]);
  assert.deepEqual(tag(xml, "LineExtensionAmount"), ["425.00", "200.00", "135.00", "90.00"]);
  assert.deepEqual(tag(xml, "Amount"), ["15.00", "10.00"]); // line discounts 2 and 3
  assert.deepEqual(tag(xml, "CompanyID"), ["313011062100003"]);
  assert.deepEqual(tag(xml, "BuildingNumber"), ["4068"]);
  assert.deepEqual(tag(xml, "PlotIdentification"), ["6949"]);
  assert.match(xml, /<cbc:InvoicedQuantity unitCode="MTR">10<\/cbc:InvoicedQuantity>/);
  assert.match(xml, /AWR-2026-000123/);
});

test("output is deterministic for the same input", () => {
  assert.equal(sampleXml(fixed), sampleXml(fixed));
});

test("text is XML-escaped", () => {
  const plan = planIndividualDocuments({ ...SAMPLE_REQUEST, lines: SAMPLE_REQUEST.lines.map((l) => ({ ...l, label: `${l.label} <&>` })) });
  const xml = buildSimplifiedInvoiceXml({ document: plan.documents[0], seller: SAMPLE_SELLER, invoiceNumber: "INV-1",
    uuid: "3cf5ee18-ee25-44ea-a444-2c37ba7f28be", ...fixed, icv: 1, pih: INITIAL_PIH });
  assert.match(xml, /&lt;&amp;&gt;/);
  assert.doesNotMatch(xml, /<&>/);
});

test("refuses unsupported documents and invalid seller or header data", () => {
  const plan = planIndividualDocuments({ ...SAMPLE_REQUEST, lines: SAMPLE_REQUEST.lines.map((l) => ({ ...l, state: "canceled", executedQuantity: undefined })) });
  const ok = { document: plan.documents[0], seller: SAMPLE_SELLER, invoiceNumber: "INV-1", uuid: "3cf5ee18-ee25-44ea-a444-2c37ba7f28be", ...fixed, icv: 1, pih: INITIAL_PIH };
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, document: plan.documents[1] }), { code: "EINV_DOCUMENT_UNSUPPORTED" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, uuid: "x" }), { code: "EINV_UUID_INVALID" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, icv: 0 }), { code: "EINV_ICV_INVALID" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, seller: { ...SAMPLE_SELLER, vatNumber: "123" } }), { code: "EINV_SELLER_INVALID" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, seller: { ...SAMPLE_SELLER, address: { ...SAMPLE_SELLER.address, postalCode: "3245" } } }), { code: "EINV_SELLER_ADDRESS_INVALID" });
});

// Optional: the official ZATCA SDK on this machine (docs/einvoice/README.md). Skipped when absent (CI).
const fatoora = join(homedir(), ".local/share/rentit-zatca/fatoora-local");
test("ZATCA SDK: signed 386 sample passes every check", { skip: !existsSync(fatoora) && "local ZATCA SDK not installed", timeout: 120000 }, () => {
  const dir = mkdtempSync(join(tmpdir(), "einv-"));
  writeFileSync(join(dir, "in.xml"), sampleXml(fixed));
  execFileSync(fatoora, ["-sign", "-invoice", "in.xml", "-signedInvoice", "signed.xml"], { cwd: dir, stdio: "pipe" });
  const out = execFileSync(fatoora, ["-validate", "-invoice", "signed.xml"], { cwd: dir, stdio: "pipe" }).toString();
  for (const check of ["XSD", "EN", "KSA", "QR", "SIGNATURE", "PIH"]) assert.match(out, new RegExp(`\\[${check}\\] validation result : PASSED`), check);
  assert.match(out, /GLOBAL VALIDATION RESULT = PASSED/);
  assert.ok(readFileSync(join(dir, "signed.xml"), "utf8").includes("<cbc:ID>QR</cbc:ID>"));
});
