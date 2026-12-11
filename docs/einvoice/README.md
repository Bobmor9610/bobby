# E-invoicing (ZATCA), local stage 1

Status: local only. Nothing here is wired to a Worker route, a migration or a deployment. RentIT keeps recording external (Daftra) invoice references (`aw_external_invoices`) until the owner approves a cut-over. Owner decision of 2026-12-12: RentIT issues the invoices itself only after it is proven compliant and able to issue.

## What exists

- `edge-api/src/services/einvoice/documentPlan.js`: for a paid individual request, it lists the documents and amounts in halalas.
  - 386: simplified prepayment invoice, issued at receipt of payment.
  - 381: credit note against the 386, one per canceled line and one per accepted partial line.
  - 388: final invoice, issued once every line is settled, with the prepayment deducted and payable 0.00.
  - It reuses `awMoney.js`, which mirrors the SQL rounding of `aw_review_execution`.
  - Document keys are stable, so replaying the same events produces the same keys.
  - The order (credit notes before the final invoice) is provisional until the accountant confirms it.
- `edge-api/src/services/einvoice/ublInvoice.js`: unsigned UBL 2.1 XML for the 386 (simplified, `name="0200000"`).
- `edge-api/scripts/einvoice-local-sample.mjs`: writes the 386 for the three-line test example. It uses the owner-provided seller data and no customer data.
- Tests: `edge-api/test/einvoiceDocumentPlan.test.js` and `edge-api/test/einvoiceUblInvoice.test.js`. The last test runs the official SDK when it is installed locally; otherwise it is skipped.

The provisional invoice reference is the request number (`AWR-…`). Orders imported from Zamil also carry an SO ID, but other orders do not, so the reference used in production is still an open owner decision.

## Local SDK (this machine only)

`~/.local/share/rentit-zatca/` holds:
- Temurin JDK 11.
- A copy of ZATCA SDK Java 238-R3.4.9 with a Linux config.
- A throwaway secp256k1 test key with a self-signed certificate.
- The wrapper `fatoora-local`.

The README in that folder records the setup. Two findings:
- The SDK's bundled `cert.pem` does not belong to its bundled private key, so anything signed with that pair fails `SIGNATURE`.
- Java 16 and later cannot verify secp256k1 (`Curve not supported`). The SDK readme states Java 11 to 14.

Run:

```bash
node edge-api/scripts/einvoice-local-sample.mjs /tmp/rentit-386.xml
~/.local/share/rentit-zatca/fatoora-local -sign -invoice /tmp/rentit-386.xml -signedInvoice /tmp/rentit-386-signed.xml
~/.local/share/rentit-zatca/fatoora-local -validate -invoice /tmp/rentit-386-signed.xml
```

Result on 2026-12-12: XSD, EN, KSA, QR, SIGNATURE, PIH and `GLOBAL VALIDATION RESULT = PASSED`. As a control, a deliberately wrong total fails with `BR-CO-15`.

## Not done yet (each a later stage)

1. XML for the 381 and the 388 with the prepayment deduction (BR-KSA-73 to BR-KSA-80, BT-113), checked with the SDK.
2. Production signing in the Worker. The Worker cannot run Java, and Web Crypto has no secp256k1, so this needs a JavaScript implementation (ECDSA secp256k1, C14N 1.1, XAdES) or a separate signing service.
3. Persistence: immutable documents, a per-unit counter (ICV) and hash chain (PIH), the reporting queue (simplified invoices within 24 hours), and archive.
4. Operational gaps from the 2026-12-12 review: line-level cancellation by a supervisor, the customer approval link for partial execution, Moyasar, and structured seller address fields in `finance_supplier_profiles`.
5. The ZATCA simulation portal, then compliance onboarding (CSID), then production. Each needs a separate owner approval.
