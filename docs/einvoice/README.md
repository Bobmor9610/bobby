# E-invoicing (ZATCA), local stages 1 and 2

Status: local only. Nothing here is wired to a Worker route, a migration or a deployment. RentIT keeps recording external (Daftra) invoice references (`aw_external_invoices`) until the owner approves a cut-over. Owner decision of 2026-12-12: RentIT issues the invoices itself only after it is proven compliant and able to issue.

## What exists

- `edge-api/src/services/einvoice/documentPlan.js`: for a paid individual request, it lists the documents and amounts in halalas.
  - 386: simplified prepayment invoice, issued at receipt of payment.
  - 381: credit note against the 386, one per canceled line and one per accepted partial line.
  - 388: final invoice, issued once every line is settled, with the prepayment deducted and payable 0.00.
  - It reuses `awMoney.js`, which mirrors the SQL rounding of `aw_review_execution`.
  - Document keys are stable, so replaying the same events produces the same keys.
  - The order (credit notes before the final invoice) is provisional until the accountant confirms it.
- `edge-api/src/services/einvoice/ublInvoice.js`: unsigned UBL 2.1 XML (simplified, `name="0200000"`) for all three types.
  - 381: `BillingReference` to the 386 and the reason in `InstructionNote` (KSA-10).
  - 388: `ActualDeliveryDate`, plus one quantity-0 prepayment line per retained original line, each referencing the 386 and carrying that line's KSA-31/KSA-32. `PrepaidAmount` (BT-113) equals the 386 gross minus the credit notes, so `PayableAmount` is 0.00.
- `edge-api/scripts/einvoice-local-sample.mjs`: writes document 0–3 of the three-line test example (386, 381 canceled line, 381 partial line, 388). It uses the owner-provided seller data and no customer data.
- Tests: `edge-api/test/einvoiceDocumentPlan.test.js` and `edge-api/test/einvoiceUblInvoice.test.js`. The last test signs and validates the full 386 → 381 → 381 → 388 chain with the official SDK, chaining PIH, when the SDK is installed locally; otherwise it is skipped.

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
# arguments: <document 0-3> <output.xml> <pih|-> <issue YYYY-MM-DDTHH:MM:SS|->
node edge-api/scripts/einvoice-local-sample.mjs 0 /tmp/rentit-386.xml - -
~/.local/share/rentit-zatca/fatoora-local -sign -invoice /tmp/rentit-386.xml -signedInvoice /tmp/rentit-386-signed.xml
~/.local/share/rentit-zatca/fatoora-local -validate -invoice /tmp/rentit-386-signed.xml
```

Results on 2026-12-12:
- 386, 381, 381 and 388, signed in sequence with the PIH chained, each passed XSD, EN, KSA, QR, SIGNATURE and PIH with zero warnings. The 388 shows TaxInclusive 302.45, Prepaid 302.45 and Payable 0.00.
- As a control, a deliberately wrong 386 total fails with `BR-CO-15` (an error).
- Severity finding: in SDK 3.4.9, BR-KSA-79, BR-KSA-80 and BR-CO-16 (the 388 prepayment rules) are warnings. A 388 with wrong prepaid VAT or a wrong prepaid amount still reports `GLOBAL VALIDATION RESULT = PASSED`. RentIT therefore enforces them itself: `ublInvoice.js` refuses (`EINV_TOTALS_INVALID`) any deduction line whose net + VAT differs from its gross, or whose VAT differs from net × 15% by more than the rule's own ±0.01, and deduction lines that do not add up to BT-113.
- Rounding finding and fix: VAT is rounded per line (as in the ledger), so the summed VAT can differ by several halalas from VAT on the total. The SDK tolerates that on document totals (BR-S-09 allows 0.01 per invoice line), but BR-KSA-79 allows only ±0.01 per deduction line. A single deduction line was therefore off for some requests, mostly ones where every line is completed. The 388 now deducts per original line instead. BR-KSA-80 sums the deduction lines, and each line meets BR-KSA-79 exactly. No amount or refund changes. In random tests of 39,008 settled requests with up to 20 lines, every 388 was accepted by the builder. The SDK passed hard cases with zero warnings: 13 completed lines 3 halalas off on the total, and 17 lines with 10 credit notes.
- An earlier option (move the halala difference into the last credit note) was dropped: it cannot help when every line is completed and no credit note exists.

## Not done yet (each a later stage)

1. The accountant confirms the per-line deduction on the 388 and the document order (credit notes before the final invoice).
2. Production signing in the Worker. The Worker cannot run Java, and Web Crypto has no secp256k1, so this needs a JavaScript implementation (ECDSA secp256k1, C14N 1.1, XAdES) or a separate signing service.
3. Persistence: immutable documents, a per-unit counter (ICV) and hash chain (PIH), the reporting queue (simplified invoices within 24 hours), and archive.
4. Operational gaps from the 2026-12-12 review: line-level cancellation by a supervisor, the customer approval link for partial execution, Moyasar, and structured seller address fields in `finance_supplier_profiles`.
5. The ZATCA simulation portal, then compliance onboarding (CSID), then production. Each needs a separate owner approval.
