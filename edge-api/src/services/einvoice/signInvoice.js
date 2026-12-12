// E-invoicing, local stage 3 (owner approval 2026-12-12): sign a simplified invoice produced by
// ublInvoice.js the way the ZATCA SDK does, in plain JavaScript (the Worker cannot run Java and Web
// Crypto has no secp256k1). Pure: no I/O, no key storage, no route. The caller supplies the key, the
// certificate and the signing time. Every recipe below was checked against SDK 238-R3.4.9 output
// (docs/einvoice/README.md):
//   invoice hash      = base64(sha256(C14N 1.1 of the invoice without UBLExtensions, cac:Signature and
//                       the QR reference)); our builder emits canonical text, so C14N = cut + strip.
//   signature         = ECDSA secp256k1 / SHA-256 over the 32 hash bytes, DER, base64.
//   certificate digest = base64(hex(sha256(certificate base64 text))).
//   signed properties  = base64(hex(sha256(the element as embedded, with xmlns:xades on it and
//                       xmlns:ds on each ds: element))).
//   QR (simplified)   = TLV tags 1-9: seller, VAT number, timestamp, amount due (BT-115), VAT, hash, signature,
//                       public key (SPKI DER), certificate signature.

import { secp256k1 } from "@noble/curves/secp256k1.js";
import { sha256 } from "@noble/hashes/sha2.js";
import { bytesToHex, utf8ToBytes } from "@noble/hashes/utils.js";

const fail = (code, detail) => { throw Object.assign(new Error(detail ? `${code}: ${detail}` : code), { code }); };

const DS_NS = "http://www.w3.org/2000/09/xmldsig#";
const XADES_NS = "http://uri.etsi.org/01903/v1.3.2#";

// ---------- bytes ----------
const toBase64 = (bytes) => {
  let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};
const fromBase64 = (text) => {
  const clean = String(text).replace(/\s+/g, "");
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(clean)) fail("EINV_SIGN_INPUT_INVALID", "base64");
  const s = atob(clean); const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
};
const hexDigestBase64 = (text) => toBase64(utf8ToBytes(bytesToHex(sha256(utf8ToBytes(text)))));

// ---------- minimal DER reader (certificate and key only) ----------
function readTlv(bytes, offset) {
  if (offset + 2 > bytes.length) fail("EINV_SIGN_INPUT_INVALID", "der");
  const tag = bytes[offset]; let len = bytes[offset + 1]; let head = 2;
  if (len & 0x80) {
    const n = len & 0x7f; if (n < 1 || n > 4) fail("EINV_SIGN_INPUT_INVALID", "der length");
    len = 0; for (let i = 0; i < n; i++) len = len * 256 + bytes[offset + 2 + i];
    head = 2 + n;
  }
  const start = offset + head; const end = start + len;
  if (end > bytes.length) fail("EINV_SIGN_INPUT_INVALID", "der overrun");
  return { tag, start, end, raw: bytes.subarray(offset, end), value: bytes.subarray(start, end) };
}
function children(bytes, tlv) {
  const out = []; let at = tlv.start;
  while (at < tlv.end) { const c = readTlv(bytes, at); out.push(c); at = c.end; }
  return out;
}
function oidText(value) {
  const parts = [Math.floor(value[0] / 40), value[0] % 40]; let n = 0;
  for (let i = 1; i < value.length; i++) { n = n * 128 + (value[i] & 0x7f); if (!(value[i] & 0x80)) { parts.push(n); n = 0; } }
  return parts.join(".");
}
// Java X500Principal.toString() labels, which is what the SDK writes into X509IssuerName.
const NAME_LABELS = Object.freeze({
  "2.5.4.3": "CN", "2.5.4.6": "C", "2.5.4.7": "L", "2.5.4.8": "ST", "2.5.4.10": "O", "2.5.4.11": "OU",
  "2.5.4.5": "SERIALNUMBER", "0.9.2342.19200300.100.1.25": "DC", "0.9.2342.19200300.100.1.1": "UID",
  "1.2.840.113549.1.9.1": "EMAILADDRESS",
});
function nameText(bytes, nameTlv) {
  const rdns = children(bytes, nameTlv).map((set) => children(bytes, set).map((atv) => {
    const [oid, val] = children(bytes, atv);
    const label = NAME_LABELS[oidText(oid.value)] || `OID.${oidText(oid.value)}`;
    return `${label}=${new TextDecoder().decode(val.value)}`;
  }).join(" + "));
  return rdns.reverse().join(", ");
}
function integerText(value) {
  let n = 0n; for (const b of value) n = n * 256n + BigInt(b);
  return n.toString();
}

/** Parse what the XAdES block and the QR need from a base64 (or PEM) X.509 certificate. */
export function parseCertificate(certificate) {
  const base64 = String(certificate).replace(/-----(BEGIN|END) CERTIFICATE-----/g, "").replace(/\s+/g, "");
  const der = fromBase64(base64);
  const cert = readTlv(der, 0);
  const [tbs, , signatureValue] = children(der, cert);
  if (!tbs || !signatureValue || signatureValue.tag !== 0x03) fail("EINV_SIGN_INPUT_INVALID", "certificate");
  const fields = children(der, tbs);
  const i = fields[0].tag === 0xa0 ? 1 : 0; // optional [0] version
  const serial = fields[i]; const issuer = fields[i + 2]; const spki = fields[i + 5];
  if (!serial || serial.tag !== 0x02 || !issuer || !spki || spki.tag !== 0x30) fail("EINV_SIGN_INPUT_INVALID", "certificate fields");
  const keyBits = children(der, spki)[1];
  const publicKey = keyBits.value.subarray(1); // drop the unused-bits byte
  return {
    base64, issuerName: nameText(der, issuer), serialNumber: integerText(serial.value),
    publicKeyInfo: spki.raw, publicKey, certificateSignature: signatureValue.value.subarray(1),
  };
}

/** A secp256k1 private key from SEC1 ("EC PRIVATE KEY") or PKCS#8 PEM/base64, or 32 raw bytes. */
export function parsePrivateKey(key) {
  if (key instanceof Uint8Array && key.length === 32) return key;
  const der = fromBase64(String(key).replace(/-----(BEGIN|END) [A-Z ]+-----/g, ""));
  const find = (tlv) => {
    for (const c of children(der, tlv)) {
      if (c.tag === 0x04 && c.value.length === 32) return c.value;           // SEC1 privateKey
      if (c.tag === 0x04 && c.value[0] === 0x30) {                           // PKCS#8 wraps SEC1
        const inner = readTlv(c.value, 0); const sub = children(c.value, inner).find((x) => x.tag === 0x04 && x.value.length === 32);
        if (sub) return sub.value;
      }
    }
    return null;
  };
  const secret = find(readTlv(der, 0));
  if (!secret || !secp256k1.utils.isValidSecretKey(secret)) fail("EINV_SIGN_INPUT_INVALID", "private key");
  return secret;
}

/** Refuses (EINV_KEY_CERT_MISMATCH) a private key whose public key is not the certificate's. */
export function assertKeyMatchesCertificate(secret, cert) {
  if (bytesToHex(secp256k1.getPublicKey(secret, false)) !== bytesToHex(cert.publicKey)) fail("EINV_KEY_CERT_MISMATCH");
}

// ---------- invoice text ----------
const SIGNATURE_RE = /<cac:Signature>[\s\S]*?<\/cac:Signature>/;
const QR_RE = /<cac:AdditionalDocumentReference>\s*<cbc:ID>QR<\/cbc:ID>[\s\S]*?<\/cac:AdditionalDocumentReference>/;
const EXT_RE = /<ext:UBLExtensions>[\s\S]*?<\/ext:UBLExtensions>/;

/**
 * C14N 1.1 of the invoice after the three ZATCA XPath exclusions. Only valid for documents in
 * canonical form (as ublInvoice.js writes them); anything else is refused rather than mis-hashed.
 */
export function canonicalInvoiceForHash(xml) {
  const body = String(xml).replace(/^\uFEFF?<\?xml[^>]*\?>\s*/, "").replace(/\s+$/, "");
  if (!body.startsWith("<Invoice ") || !body.endsWith("</Invoice>")) fail("EINV_XML_NOT_CANONICAL", "root");
  const cut = body.replace(EXT_RE, "").replace(SIGNATURE_RE, "").replace(QR_RE, "");
  if (/\/>|&apos;|&quot;|\r|<!--|<!\[CDATA\[|<\?/.test(cut)) fail("EINV_XML_NOT_CANONICAL", "content");
  // C14N sorts attributes (namespace declarations first, then by name); refuse any element that is not.
  for (const tag of cut.matchAll(/<[A-Za-z][\w:.-]*((?:\s+[\w:.-]+="[^"]*")+)\s*>/g)) {
    const names = [...tag[1].matchAll(/([\w:.-]+)="/g)].map((m) => m[1]);
    const key = (n) => (n === "xmlns" ? "0" : n.startsWith("xmlns:") ? `1${n.slice(6)}` : `2${n}`);
    for (let i = 1; i < names.length; i++) if (key(names[i - 1]) > key(names[i])) fail("EINV_XML_NOT_CANONICAL", `attribute order ${names[i - 1]}`);
  }
  return cut;
}

export function invoiceHash(xml) {
  return toBase64(sha256(utf8ToBytes(canonicalInvoiceForHash(xml))));
}

const pick = (xml, re, what) => { const m = xml.match(re); if (!m) fail("EINV_XML_NOT_CANONICAL", what); return m[1]; };
const unescape = (s) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#xD;/g, "\r").replace(/&amp;/g, "&");

function qrTlv(entries) {
  const parts = [];
  for (const [tag, value] of entries) {
    const bytes = typeof value === "string" ? utf8ToBytes(value) : value;
    if (bytes.length > 255) fail("EINV_QR_INVALID", `tag ${tag} too long`);
    parts.push(Uint8Array.of(tag, bytes.length), bytes);
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0)); let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return toBase64(out);
}

function signedPropertiesXml(signingTime, certDigest, cert) {
  // Indentation matches the SDK's; the digest is taken over exactly this text (plus namespaces).
  return `<xades:SignedProperties Id="xadesSignedProperties">
                                    <xades:SignedSignatureProperties>
                                        <xades:SigningTime>${signingTime}</xades:SigningTime>
                                        <xades:SigningCertificate>
                                            <xades:Cert>
                                                <xades:CertDigest>
                                                    <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
                                                    <ds:DigestValue>${certDigest}</ds:DigestValue>
                                                </xades:CertDigest>
                                                <xades:IssuerSerial>
                                                    <ds:X509IssuerName>${escapeText(cert.issuerName)}</ds:X509IssuerName>
                                                    <ds:X509SerialNumber>${cert.serialNumber}</ds:X509SerialNumber>
                                                </xades:IssuerSerial>
                                            </xades:Cert>
                                        </xades:SigningCertificate>
                                    </xades:SignedSignatureProperties>
                                </xades:SignedProperties>`;
}
const escapeText = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

function signedPropertiesDigest(text) {
  const withNs = text
    .replace("<xades:SignedProperties ", `<xades:SignedProperties xmlns:xades="${XADES_NS}" `)
    .replace(/<ds:(\w+)([ >])/g, (m, name, next) => `<ds:${name} xmlns:ds="${DS_NS}"${next}`);
  return hexDigestBase64(withNs);
}

function extensionsXml({ hash, signedPropsDigest, signature, cert, signedProps }) {
  return `<ext:UBLExtensions>
    <ext:UBLExtension>
        <ext:ExtensionURI>urn:oasis:names:specification:ubl:dsig:enveloped:xades</ext:ExtensionURI>
        <ext:ExtensionContent>
            <sig:UBLDocumentSignatures xmlns:sig="urn:oasis:names:specification:ubl:schema:xsd:CommonSignatureComponents-2" xmlns:sac="urn:oasis:names:specification:ubl:schema:xsd:SignatureAggregateComponents-2" xmlns:sbc="urn:oasis:names:specification:ubl:schema:xsd:SignatureBasicComponents-2">
                <sac:SignatureInformation>
                    <cbc:ID>urn:oasis:names:specification:ubl:signature:1</cbc:ID>
                    <sbc:ReferencedSignatureID>urn:oasis:names:specification:ubl:signature:Invoice</sbc:ReferencedSignatureID>
                    <ds:Signature xmlns:ds="${DS_NS}" Id="signature">
                        <ds:SignedInfo>
                            <ds:CanonicalizationMethod Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>
                            <ds:SignatureMethod Algorithm="http://www.w3.org/2001/04/xmldsig-more#ecdsa-sha256"/>
                            <ds:Reference Id="invoiceSignedData" URI="">
                                <ds:Transforms>
                                    <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                        <ds:XPath>not(//ancestor-or-self::ext:UBLExtensions)</ds:XPath>
                                    </ds:Transform>
                                    <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                        <ds:XPath>not(//ancestor-or-self::cac:Signature)</ds:XPath>
                                    </ds:Transform>
                                    <ds:Transform Algorithm="http://www.w3.org/TR/1999/REC-xpath-19991116">
                                        <ds:XPath>not(//ancestor-or-self::cac:AdditionalDocumentReference[cbc:ID='QR'])</ds:XPath>
                                    </ds:Transform>
                                    <ds:Transform Algorithm="http://www.w3.org/2006/12/xml-c14n11"/>
                                </ds:Transforms>
                                <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
                                <ds:DigestValue>${hash}</ds:DigestValue>
                            </ds:Reference>
                            <ds:Reference Type="http://www.w3.org/2000/09/xmldsig#SignatureProperties" URI="#xadesSignedProperties">
                                <ds:DigestMethod Algorithm="http://www.w3.org/2001/04/xmlenc#sha256"/>
                                <ds:DigestValue>${signedPropsDigest}</ds:DigestValue>
                            </ds:Reference>
                        </ds:SignedInfo>
                        <ds:SignatureValue>${signature}</ds:SignatureValue>
                        <ds:KeyInfo>
                            <ds:X509Data>
                                <ds:X509Certificate>${cert.base64}</ds:X509Certificate>
                            </ds:X509Data>
                        </ds:KeyInfo>
                        <ds:Object>
                            <xades:QualifyingProperties xmlns:xades="${XADES_NS}" Target="signature">
                                ${signedProps}
                            </xades:QualifyingProperties>
                        </ds:Object>
                    </ds:Signature>
                </sac:SignatureInformation>
            </sig:UBLDocumentSignatures>
        </ext:ExtensionContent>
    </ext:UBLExtension>
</ext:UBLExtensions>`;
}

/**
 * @param {object} p
 * @param {string} p.xml          unsigned invoice from buildSimplifiedInvoiceXml
 * @param {string|Uint8Array} p.privateKey  secp256k1 key (SEC1/PKCS#8 PEM or base64, or 32 bytes)
 * @param {string} p.certificate  the CSID certificate (base64 or PEM) issued for that key
 * @param {string} p.signingTime  "YYYY-MM-DDTHH:MM:SS", supplied by the caller (no clock here)
 * @returns {{ xml: string, invoiceHash: string, qr: string, signature: string }}
 */
export function signSimplifiedInvoice(p) {
  const xml = String(p?.xml || "");
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}$/.test(String(p?.signingTime))) fail("EINV_SIGN_INPUT_INVALID", "signingTime");
  if (EXT_RE.test(xml) || QR_RE.test(xml)) fail("EINV_ALREADY_SIGNED");
  if (!SIGNATURE_RE.test(xml)) fail("EINV_XML_NOT_CANONICAL", "cac:Signature");
  const secret = parsePrivateKey(p.privateKey);
  const cert = parseCertificate(p.certificate);
  assertKeyMatchesCertificate(secret, cert);

  // Final layout first: the QR reference before cac:Signature and UBLExtensions as the first child.
  // Their own markup is excluded from the hash, but the whitespace around them is not, so the hash is
  // taken on this skeleton and the placeholders are filled in afterwards.
  const EXT = "<ext:UBLExtensions></ext:UBLExtensions>";
  const QR = "<cac:AdditionalDocumentReference><cbc:ID>QR</cbc:ID></cac:AdditionalDocumentReference>";
  const rootEnd = xml.indexOf(">", xml.indexOf("<Invoice ")) + 1;
  const skeleton = `${xml.slice(0, rootEnd)}\n  ${EXT}${xml.slice(rootEnd)}`.replace("<cac:Signature>", `${QR}\n  <cac:Signature>`);
  const hash = invoiceHash(skeleton);
  const signature = toBase64(secp256k1.sign(fromBase64(hash), secret, { format: "der" }));

  const supplier = pick(xml, /<cac:AccountingSupplierParty>([\s\S]*?)<\/cac:AccountingSupplierParty>/, "supplier");
  const head = xml.split("<cac:InvoiceLine>")[0];
  const qr = qrTlv([
    [1, unescape(pick(supplier, /<cbc:RegistrationName>([^<]*)<\/cbc:RegistrationName>/, "seller name"))],
    [2, pick(supplier, /<cac:PartyTaxScheme>\s*<cbc:CompanyID>([^<]*)<\/cbc:CompanyID>/, "vat number")],
    [3, `${pick(xml, /<cbc:IssueDate>([^<]*)<\/cbc:IssueDate>/, "issue date")}T${pick(xml, /<cbc:IssueTime>([^<]*)<\/cbc:IssueTime>/, "issue time")}`],
    [4, pick(xml, /<cbc:PayableAmount currencyID="SAR">([^<]*)<\/cbc:PayableAmount>/, "amount due")], // BT-115, as the SDK writes it
    [5, pick(head, /<cac:TaxTotal>\s*<cbc:TaxAmount currencyID="SAR">([^<]*)<\/cbc:TaxAmount>/, "vat total")],
    [6, hash],
    [7, signature],
    [8, cert.publicKeyInfo],
    [9, cert.certificateSignature],
  ]);

  const certDigest = hexDigestBase64(cert.base64);
  const signedProps = signedPropertiesXml(p.signingTime, certDigest, cert);
  const ext = extensionsXml({ hash, signedPropsDigest: signedPropertiesDigest(signedProps), signature, cert, signedProps });
  const qrXml = `<cac:AdditionalDocumentReference>
    <cbc:ID>QR</cbc:ID>
    <cac:Attachment>
      <cbc:EmbeddedDocumentBinaryObject mimeCode="text/plain">${qr}</cbc:EmbeddedDocumentBinaryObject>
    </cac:Attachment>
  </cac:AdditionalDocumentReference>`;
  const signed = skeleton.replace(EXT, () => ext).replace(QR, () => qrXml);
  if (invoiceHash(signed) !== hash) fail("EINV_INVARIANT", "hash changed by signing");
  return { xml: signed, invoiceHash: hash, qr, signature };
}
