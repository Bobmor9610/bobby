// E-invoicing, local stage 1: unsigned UBL 2.1 XML for a simplified (KSA-2 "02") document planned
// by documentPlan.js. Signing, the QR code and the UBLExtensions block are added by signInvoice.js
// (or by the ZATCA SDK in local cross-checks). Not wired to any
// route. Field names follow the ZATCA XML implementation standard (see docs/einvoice/README.md).

import { formatMoney, parseMoney, parseQuantity, roundDiv } from "../awMoney.js";

const fail = (code, detail) => { throw Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code }); };

// Text content only (no dynamic attribute values here), escaped exactly as C14N 1.1 writes it, so the
// document is already in canonical form and signInvoice.js can hash it without a full XML parser.
const escapeXml = (value) => String(value)
  .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/\r/g, "&#xD;");

const UNIT_CODES = Object.freeze({ "متر": "MTR", "م": "MTR", "متر طولي": "MTR" });
const unitCode = (unit) => UNIT_CODES[String(unit || "").trim()] || "PCE";

const SUPPORTED = new Set(["386", "381", "388"]);

function requireText(value, code) {
  if (typeof value !== "string" || value.trim() === "") fail(code);
  return value.trim();
}

function sellerXml(seller) {
  const vat = requireText(seller?.vatNumber, "EINV_SELLER_INVALID");
  if (!/^3\d{13}3$/.test(vat)) fail("EINV_SELLER_INVALID", "vatNumber");
  const cr = requireText(seller.crNumber, "EINV_SELLER_INVALID");
  const a = seller.address || {};
  for (const key of ["buildingNumber", "street", "district", "city", "postalCode"]) requireText(a[key], "EINV_SELLER_ADDRESS_INVALID");
  if (!/^\d{4}$/.test(a.buildingNumber)) fail("EINV_SELLER_ADDRESS_INVALID", "buildingNumber");
  if (!/^\d{5}$/.test(a.postalCode)) fail("EINV_SELLER_ADDRESS_INVALID", "postalCode");
  return `  <cac:AccountingSupplierParty>
    <cac:Party>
      <cac:PartyIdentification>
        <cbc:ID schemeID="CRN">${escapeXml(cr)}</cbc:ID>
      </cac:PartyIdentification>
      <cac:PostalAddress>
        <cbc:StreetName>${escapeXml(a.street)}</cbc:StreetName>
        <cbc:BuildingNumber>${escapeXml(a.buildingNumber)}</cbc:BuildingNumber>${a.additionalNumber ? `
        <cbc:PlotIdentification>${escapeXml(a.additionalNumber)}</cbc:PlotIdentification>` : ""}
        <cbc:CitySubdivisionName>${escapeXml(a.district)}</cbc:CitySubdivisionName>
        <cbc:CityName>${escapeXml(a.city)}</cbc:CityName>
        <cbc:PostalZone>${escapeXml(a.postalCode)}</cbc:PostalZone>
        <cac:Country>
          <cbc:IdentificationCode>SA</cbc:IdentificationCode>
        </cac:Country>
      </cac:PostalAddress>
      <cac:PartyTaxScheme>
        <cbc:CompanyID>${escapeXml(vat)}</cbc:CompanyID>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:PartyTaxScheme>
      <cac:PartyLegalEntity>
        <cbc:RegistrationName>${escapeXml(requireText(seller.legalNameAr, "EINV_SELLER_INVALID"))}</cbc:RegistrationName>
      </cac:PartyLegalEntity>
    </cac:Party>
  </cac:AccountingSupplierParty>`;
}

const taxCategory = (percent, indent) => `${indent}<cac:TaxCategory>
${indent}  <cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5305">S</cbc:ID>
${indent}  <cbc:Percent>${percent}</cbc:Percent>
${indent}  <cac:TaxScheme>
${indent}    <cbc:ID schemeAgencyID="6" schemeID="UN/ECE 5153">VAT</cbc:ID>
${indent}  </cac:TaxScheme>
${indent}</cac:TaxCategory>`;

function lineXml(line, percent) {
  const quantity = parseQuantity(line.quantity);
  const price = parseMoney(line.unitPrice);
  const net = parseMoney(line.net);
  const allowance = roundDiv(quantity * price, 100n) - net; // the line's share of the approved discount
  if (allowance < 0n) fail("EINV_LINE_INVALID", `line ${line.lineNo}`);
  const allowanceXml = allowance === 0n ? "" : `
    <cac:AllowanceCharge>
      <cbc:ChargeIndicator>false</cbc:ChargeIndicator>
      <cbc:AllowanceChargeReason>discount</cbc:AllowanceChargeReason>
      <cbc:Amount currencyID="SAR">${formatMoney(allowance)}</cbc:Amount>
    </cac:AllowanceCharge>`;
  return `  <cac:InvoiceLine>
    <cbc:ID>${line.lineNo}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="${unitCode(line.unit)}">${escapeXml(line.quantity)}</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="SAR">${line.net}</cbc:LineExtensionAmount>${allowanceXml}
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="SAR">${line.vat}</cbc:TaxAmount>
      <cbc:RoundingAmount currencyID="SAR">${line.gross}</cbc:RoundingAmount>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Name>${escapeXml(line.label)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${percent}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="SAR">${line.unitPrice}</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`;
}


// KSA-10: reason for issuing a credit note (shown to the customer).
const CREDIT_REASONS = Object.freeze({
  line_canceled: "إلغاء بند قبل بدء التنفيذ ورد مبلغه | Line canceled before work started, amount refunded",
  partial_execution: "تنفيذ جزئي للبند ورد قيمة غير المنفذ | Partial execution, unexecuted part refunded",
});

function requireSupplyDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value || "")) fail("EINV_SUPPLY_DATE_INVALID");
  return value;
}

// The prepayment adjustment line of a final invoice (KSA-26..KSA-34): quantity 0, amount 0, and a
// tax subtotal carrying the prepaid taxable amount and VAT, referencing the 386.
function prepaymentLineXml(id, pp, original, percent, requestRef) {
  return `  <cac:InvoiceLine>
    <cbc:ID>${id}</cbc:ID>
    <cbc:InvoicedQuantity unitCode="PCE">0.00</cbc:InvoicedQuantity>
    <cbc:LineExtensionAmount currencyID="SAR">0.00</cbc:LineExtensionAmount>
    <cac:DocumentReference>
      <cbc:ID>${escapeXml(original.number)}</cbc:ID>
      <cbc:UUID>${original.uuid}</cbc:UUID>
      <cbc:IssueDate>${original.issueDate}</cbc:IssueDate>
      <cbc:IssueTime>${original.issueTime}</cbc:IssueTime>
      <cbc:DocumentTypeCode>386</cbc:DocumentTypeCode>
    </cac:DocumentReference>
    <cac:TaxTotal>
      <cbc:TaxAmount currencyID="SAR">0.00</cbc:TaxAmount>
      <cbc:RoundingAmount currencyID="SAR">0.00</cbc:RoundingAmount>
      <cac:TaxSubtotal>
        <cbc:TaxableAmount currencyID="SAR">${pp.net}</cbc:TaxableAmount>
        <cbc:TaxAmount currencyID="SAR">${pp.vat}</cbc:TaxAmount>
${taxCategory(percent, "        ")}
      </cac:TaxSubtotal>
    </cac:TaxTotal>
    <cac:Item>
      <cbc:Name>${escapeXml(pp.lineNo ? `دفعة مقدمة مستلمة عن ${requestRef} بند ${pp.lineNo} | Advance received, line ${pp.lineNo}` : `دفعة مقدمة مستلمة عن ${requestRef} | Advance received`)}</cbc:Name>
      <cac:ClassifiedTaxCategory>
        <cbc:ID>S</cbc:ID>
        <cbc:Percent>${percent}</cbc:Percent>
        <cac:TaxScheme>
          <cbc:ID>VAT</cbc:ID>
        </cac:TaxScheme>
      </cac:ClassifiedTaxCategory>
    </cac:Item>
    <cac:Price>
      <cbc:PriceAmount currencyID="SAR">0.00</cbc:PriceAmount>
    </cac:Price>
  </cac:InvoiceLine>`;
}

/**
 * @param {object} p
 * @param {object} p.document  one entry of planIndividualDocuments().documents; lines need unitPrice
 * @param {object} p.seller    { legalNameAr, vatNumber, crNumber, address: { buildingNumber, street, district, city, postalCode, additionalNumber } }
 * @param {string} p.invoiceNumber, p.uuid, p.issueDate (YYYY-MM-DD), p.issueTime (HH:MM:SS), p.pih (base64)
 * @param {number} p.icv       invoice counter value, integer >= 1
 * @param {string} p.vatPercent "15.00"
 * @param {object} [p.original] the 386 this document refers to: { number, uuid, issueDate, issueTime } (381 and 388)
 * @param {string} [p.supplyDate] YYYY-MM-DD, actual delivery date (388)
 */
export function buildSimplifiedInvoiceXml(p) {
  const doc = p?.document;
  if (!doc || !SUPPORTED.has(doc.typeCode)) fail("EINV_DOCUMENT_UNSUPPORTED", String(doc?.typeCode));
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(p.uuid || "")) fail("EINV_UUID_INVALID");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(p.issueDate || "") || !/^\d{2}:\d{2}:\d{2}$/.test(p.issueTime || "")) fail("EINV_ISSUE_TIME_INVALID");
  if (!Number.isInteger(p.icv) || p.icv < 1) fail("EINV_ICV_INVALID");
  requireText(p.pih, "EINV_PIH_INVALID");
  const invoiceNumber = requireText(p.invoiceNumber, "EINV_NUMBER_INVALID");
  const percent = p.vatPercent || "15.00";
  const a = doc.amounts;
  const lineTotal = doc.lines.reduce((sum, line) => sum + parseMoney(line.net), 0n);
  if (formatMoney(lineTotal) !== a.net) fail("EINV_TOTALS_INVALID", "lines != net");
  const requestRef = doc.key.split(":")[0];
  const original = doc.typeCode === "386" ? null : p.original;
  if (original) {
    requireText(original.number, "EINV_REFERENCE_INVALID");
    if (!/^[0-9a-f-]{36}$/.test(original.uuid || "") || !/^\d{4}-\d{2}-\d{2}$/.test(original.issueDate || "") || !/^\d{2}:\d{2}:\d{2}$/.test(original.issueTime || "")) fail("EINV_REFERENCE_INVALID");
  } else if (doc.typeCode !== "386") fail("EINV_REFERENCE_INVALID");
  const note = {
    386: `دفعة مقدمة عن طلب الأعمال الإضافية ${requestRef}`,
    381: `إشعار دائن عن طلب الأعمال الإضافية ${requestRef}`,
    388: `فاتورة نهائية عن طلب الأعمال الإضافية ${requestRef}`,
  }[doc.typeCode];
  const billingReference = doc.typeCode === "381" ? `
  <cac:BillingReference>
    <cac:InvoiceDocumentReference>
      <cbc:ID>${escapeXml(original.number)}</cbc:ID>
    </cac:InvoiceDocumentReference>
  </cac:BillingReference>` : "";
  const delivery = doc.typeCode === "388" ? `
  <cac:Delivery>
    <cbc:ActualDeliveryDate>${requireSupplyDate(p.supplyDate)}</cbc:ActualDeliveryDate>
  </cac:Delivery>` : "";
  const instruction = doc.typeCode === "381" ? `
    <cbc:InstructionNote>${escapeXml(CREDIT_REASONS[doc.reason] || fail("EINV_REASON_INVALID", doc.reason))}</cbc:InstructionNote>` : "";
  let prepaid = "0.00"; let payable = a.gross; let prepaymentLine = "";
  if (doc.typeCode === "388") {
    const pp = doc.prepayment;
    if (!pp || parseMoney(pp.gross) !== parseMoney(a.prepaid)) fail("EINV_TOTALS_INVALID", "prepayment");
    prepaid = a.prepaid; payable = a.payable;
    if (parseMoney(a.gross) - parseMoney(prepaid) !== parseMoney(payable)) fail("EINV_TOTALS_INVALID", "payable");
    // The ZATCA SDK reports BR-KSA-79/80 only as warnings, so enforce them here. One deduction line per
    // original line: KSA-32 = KSA-31 x rate within the rule's +/-0.01, and the sum of KSA-31 + KSA-32 = BT-113.
    const parts = Array.isArray(doc.prepayments) && doc.prepayments.length ? doc.prepayments : [pp];
    const basisPoints = BigInt(Math.round(Number(percent) * 100));
    let partsGross = 0n;
    for (const part of parts) {
      const net = parseMoney(part.net); const vat = parseMoney(part.vat);
      if (net + vat !== parseMoney(part.gross)) fail("EINV_TOTALS_INVALID", "prepayment split");
      const scaled = net * basisPoints; const gap = vat - (scaled + (scaled >= 0n ? 5000n : -5000n)) / 10000n;
      if (gap > 1n || gap < -1n) fail("EINV_TOTALS_INVALID", "prepayment vat");
      partsGross += net + vat;
    }
    if (partsGross !== parseMoney(a.prepaid)) fail("EINV_TOTALS_INVALID", "prepayment parts");
    prepaymentLine = parts.map((part, i) => "\n" + prepaymentLineXml(doc.lines.length + 1 + i, part, original, percent, requestRef)).join("");
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2" xmlns:cac="urn:oasis:names:specification:ubl:schema:xsd:CommonAggregateComponents-2" xmlns:cbc="urn:oasis:names:specification:ubl:schema:xsd:CommonBasicComponents-2" xmlns:ext="urn:oasis:names:specification:ubl:schema:xsd:CommonExtensionComponents-2">
  <cbc:ProfileID>reporting:1.0</cbc:ProfileID>
  <cbc:ID>${escapeXml(invoiceNumber)}</cbc:ID>
  <cbc:UUID>${p.uuid}</cbc:UUID>
  <cbc:IssueDate>${p.issueDate}</cbc:IssueDate>
  <cbc:IssueTime>${p.issueTime}</cbc:IssueTime>
  <cbc:InvoiceTypeCode name="${doc.subtype}">${doc.typeCode}</cbc:InvoiceTypeCode>
  <cbc:Note languageID="ar">${escapeXml(note)}</cbc:Note>
  <cbc:DocumentCurrencyCode>SAR</cbc:DocumentCurrencyCode>
  <cbc:TaxCurrencyCode>SAR</cbc:TaxCurrencyCode>${billingReference}
  <cac:AdditionalDocumentReference>
    <cbc:ID>ICV</cbc:ID>
    <cbc:UUID>${p.icv}</cbc:UUID>
  </cac:AdditionalDocumentReference>
  <cac:AdditionalDocumentReference>
    <cbc:ID>PIH</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${escapeXml(p.pih)}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>
  <cac:Signature>
    <cbc:ID>urn:oasis:names:specification:ubl:signature:Invoice</cbc:ID>
    <cbc:SignatureMethod>urn:oasis:names:specification:ubl:dsig:enveloped:xades</cbc:SignatureMethod>
  </cac:Signature>
${sellerXml(p.seller)}
  <cac:AccountingCustomerParty>
  </cac:AccountingCustomerParty>${delivery}
  <cac:PaymentMeans>
    <cbc:PaymentMeansCode>${p.paymentMeansCode || "10"}</cbc:PaymentMeansCode>${instruction}
  </cac:PaymentMeans>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="SAR">${a.vat}</cbc:TaxAmount>
  </cac:TaxTotal>
  <cac:TaxTotal>
    <cbc:TaxAmount currencyID="SAR">${a.vat}</cbc:TaxAmount>
    <cac:TaxSubtotal>
      <cbc:TaxableAmount currencyID="SAR">${a.net}</cbc:TaxableAmount>
      <cbc:TaxAmount currencyID="SAR">${a.vat}</cbc:TaxAmount>
${taxCategory(percent, "      ")}
    </cac:TaxSubtotal>
  </cac:TaxTotal>
  <cac:LegalMonetaryTotal>
    <cbc:LineExtensionAmount currencyID="SAR">${a.net}</cbc:LineExtensionAmount>
    <cbc:TaxExclusiveAmount currencyID="SAR">${a.net}</cbc:TaxExclusiveAmount>
    <cbc:TaxInclusiveAmount currencyID="SAR">${a.gross}</cbc:TaxInclusiveAmount>
    <cbc:AllowanceTotalAmount currencyID="SAR">0.00</cbc:AllowanceTotalAmount>
    <cbc:PrepaidAmount currencyID="SAR">${prepaid}</cbc:PrepaidAmount>
    <cbc:PayableAmount currencyID="SAR">${payable}</cbc:PayableAmount>
  </cac:LegalMonetaryTotal>
${doc.lines.map((line) => lineXml(line, percent)).join("\n")}${prepaymentLine}
</Invoice>
`;
}
