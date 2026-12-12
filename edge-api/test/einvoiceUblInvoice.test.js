import assert from "node:assert/strict";
import { existsSync, mkdtempSync, writeFileSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir, homedir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { planIndividualDocuments } from "../src/services/einvoice/documentPlan.js";
import { buildSimplifiedInvoiceXml } from "../src/services/einvoice/ublInvoice.js";
import { signSimplifiedInvoice } from "../src/services/einvoice/signInvoice.js";
import { INITIAL_PIH, SAMPLE_PREPAYMENT_REF, SAMPLE_REQUEST, SAMPLE_SETTLED_REQUEST, SAMPLE_SELLER, sampleDocumentXml, sampleXml } from "../scripts/einvoice-local-sample.mjs";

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
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, document: { ...plan.documents[0], typeCode: "383" } }), { code: "EINV_DOCUMENT_UNSUPPORTED" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, document: plan.documents[1] }), { code: "EINV_REFERENCE_INVALID" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, uuid: "x" }), { code: "EINV_UUID_INVALID" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, icv: 0 }), { code: "EINV_ICV_INVALID" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, seller: { ...SAMPLE_SELLER, vatNumber: "123" } }), { code: "EINV_SELLER_INVALID" });
  assert.throws(() => buildSimplifiedInvoiceXml({ ...ok, seller: { ...SAMPLE_SELLER, address: { ...SAMPLE_SELLER.address, postalCode: "3245" } } }), { code: "EINV_SELLER_ADDRESS_INVALID" });
});

test("381 credit notes reference the 386 and state their reason", () => {
  const line2 = sampleDocumentXml(1, fixed);
  assert.match(line2, /<cbc:InvoiceTypeCode name="0200000">381<\/cbc:InvoiceTypeCode>/);
  assert.match(line2, /<cac:BillingReference>\s*<cac:InvoiceDocumentReference>\s*<cbc:ID>INV-2026-000001<\/cbc:ID>/);
  assert.match(line2, /<cbc:InstructionNote>إلغاء بند قبل بدء التنفيذ/);
  assert.deepEqual(tag(line2, "TaxInclusiveAmount"), ["155.25"]);
  const line3 = sampleDocumentXml(2, fixed);
  assert.match(line3, /<cbc:InstructionNote>تنفيذ جزئي للبند/);
  assert.deepEqual(tag(line3, "TaxInclusiveAmount"), ["31.05"]);
  assert.match(line3, /<cbc:InvoicedQuantity unitCode="MTR">3<\/cbc:InvoicedQuantity>/);
  assert.deepEqual(tag(line3, "Amount"), ["3.00"]); // the canceled share of the 10.00 discount
});

test("388 deducts the prepayment with a consistent split (BR-KSA-79/80 are only SDK warnings)", () => {
  const xml = sampleDocumentXml(3, fixed);
  assert.match(xml, /<cbc:InvoiceTypeCode name="0200000">388<\/cbc:InvoiceTypeCode>/);
  assert.match(xml, /<cbc:ActualDeliveryDate>2026-12-12<\/cbc:ActualDeliveryDate>/);
  assert.deepEqual(tag(xml, "TaxInclusiveAmount"), ["302.45"]);
  assert.deepEqual(tag(xml, "PrepaidAmount"), ["302.45"]);
  assert.deepEqual(tag(xml, "PayableAmount"), ["0.00"]);
  assert.match(xml, /<cbc:DocumentTypeCode>386<\/cbc:DocumentTypeCode>/);
  assert.match(xml, new RegExp(`<cbc:UUID>${SAMPLE_PREPAYMENT_REF.uuid}</cbc:UUID>`));
  // One deduction line per original line (lines 1 and 3 are retained): KSA-31 x 15% = KSA-32 on each,
  // and their sum 230.00 + 72.45 = BT-113. The first TaxableAmount is the document subtotal.
  assert.deepEqual(tag(xml, "TaxableAmount"), ["263.00", "200.00", "63.00"]);
  assert.equal((xml.match(/<cbc:DocumentTypeCode>386<\/cbc:DocumentTypeCode>/g) || []).length, 2);
  assert.match(xml, /بند 1 \| Advance received, line 1/);
  assert.match(xml, /<cbc:TaxAmount currencyID="SAR">30.00<\/cbc:TaxAmount>/);
  assert.match(xml, /<cbc:TaxAmount currencyID="SAR">9.45<\/cbc:TaxAmount>/);
});

test("388 refuses a prepayment split the SDK would only warn about", () => {
  const plan = planIndividualDocuments(SAMPLE_SETTLED_REQUEST);
  const doc388 = plan.documents.find((d) => d.typeCode === "388");
  const base = { seller: SAMPLE_SELLER, invoiceNumber: "INV-2026-000002", uuid: "3cf5ee18-ee25-44ea-a444-2c37ba7f28be", issueDate: "2026-12-12", issueTime: "10:00:00", icv: 4, pih: INITIAL_PIH, original: SAMPLE_PREPAYMENT_REF, supplyDate: "2026-12-12" };
  assert.doesNotThrow(() => buildSimplifiedInvoiceXml({ ...base, document: doc388 }));
  const withParts = (parts) => ({ ...doc388, prepayments: parts });
  const [p1, p3] = doc388.prepayments;
  assert.deepEqual([p1, p3], [{ lineNo: 1, net: "200.00", vat: "30.00", gross: "230.00" }, { lineNo: 3, net: "63.00", vat: "9.45", gross: "72.45" }]);
  // Wrong VAT on one deduction line (KSA-32 != KSA-31 x 15%), with the split kept consistent.
  assert.throws(() => buildSimplifiedInvoiceXml({ ...base, document: withParts([{ ...p1, vat: "29.95", gross: "229.95" }, { ...p3, vat: "9.50", gross: "72.50" }]) }), { code: "EINV_TOTALS_INVALID" });
  // Net + VAT != gross on a deduction line.
  assert.throws(() => buildSimplifiedInvoiceXml({ ...base, document: withParts([{ ...p1, net: "200.05" }, p3]) }), { code: "EINV_TOTALS_INVALID" });
  // Deduction lines that do not add up to BT-113.
  assert.throws(() => buildSimplifiedInvoiceXml({ ...base, document: withParts([p1]) }), { code: "EINV_TOTALS_INVALID" });
  // A one-halala gap is inside BR-KSA-79's own tolerance and must not block the invoice.
  const oneHalala = { ...doc388, amounts: { ...doc388.amounts, vat: "39.46", gross: "302.46", prepaid: "302.46" }, prepayment: { net: "263.00", vat: "39.46", gross: "302.46" }, prepayments: [{ ...p1, vat: "30.01", gross: "230.01" }, p3] };
  assert.doesNotThrow(() => buildSimplifiedInvoiceXml({ ...base, document: oneHalala }));
});

// Optional: the official ZATCA SDK on this machine (docs/einvoice/README.md). Skipped when absent (CI).
const fatoora = join(homedir(), ".local/share/rentit-zatca/fatoora-local");
const sdkConfig = join(homedir(), ".local/share/rentit-zatca/sdk/Configuration/config.local-test.json");
const testKeys = join(homedir(), ".local/share/rentit-zatca/testkeys");
const sdkRun = (dir, configFile, args) => execFileSync("bash", ["-c", `export PATH="$HOME/.local/share/rentit-zatca/jdk11/bin:$PATH" FATOORA_HOME="$HOME/.local/share/rentit-zatca/sdk/Apps"; exec bash "$FATOORA_HOME/fatoora" "$@"`, "fatoora", ...args], { cwd: dir, env: { ...process.env, SDK_CONFIG: configFile }, stdio: "pipe" }).toString();
const assertAllPassed = (out, label) => {
  for (const check of ["XSD", "EN", "KSA", "QR", "SIGNATURE", "PIH"]) assert.match(out, new RegExp(`\\[${check}\\] validation result : PASSED`), `${label} ${check}`);
  assert.match(out, /GLOBAL VALIDATION RESULT = PASSED/, label);
  assert.doesNotMatch(out, /\[WARN\]/, `${label} warnings`);
};

for (const signer of ["sdk", "rentit"]) {
  test(`ZATCA SDK validates the 386 -> 381 -> 381 -> 388 chain signed by ${signer === "sdk" ? "the SDK" : "RentIT (signInvoice.js)"} with zero warnings`, { skip: (!existsSync(fatoora) || !existsSync(join(testKeys, "key.pem"))) && "local ZATCA SDK or test key not installed", timeout: 300000 }, () => {
    const dir = mkdtempSync(join(tmpdir(), "einv-"));
    const config = JSON.parse(readFileSync(sdkConfig, "utf8"));
    const privateKey = readFileSync(join(testKeys, "key.pem"), "utf8"); const certificate = readFileSync(join(testKeys, "cert.pem"), "utf8");
    let pih = INITIAL_PIH;
    for (const index of [0, 1, 2, 3]) {
      writeFileSync(join(dir, `pih${index}.txt`), pih);
      const configFile = join(dir, `config${index}.json`);
      writeFileSync(configFile, JSON.stringify({ ...config, pihPath: join(dir, `pih${index}.txt`) }));
      const xml = sampleDocumentXml(index, { ...fixed, pih });
      if (signer === "sdk") {
        writeFileSync(join(dir, `in${index}.xml`), xml);
        pih = sdkRun(dir, configFile, ["-sign", "-invoice", `in${index}.xml`, "-signedInvoice", `signed${index}.xml`]).match(/INVOICE HASH = ([A-Za-z0-9+/=]+)/)[1];
      } else {
        const r = signSimplifiedInvoice({ xml, privateKey, certificate, signingTime: `2026-12-12T10:2${index}:00` });
        writeFileSync(join(dir, `signed${index}.xml`), r.xml);
        assert.match(sdkRun(dir, configFile, ["-generateHash", "-invoice", `signed${index}.xml`]), new RegExp(`INVOICE HASH = ${r.invoiceHash.replace(/[+/]/g, "\\$&")}`), `doc ${index} hash`);
        pih = r.invoiceHash;
      }
      assertAllPassed(sdkRun(dir, configFile, ["-validate", "-invoice", `signed${index}.xml`]), `${signer} doc ${index}`);
    }
  });
}
