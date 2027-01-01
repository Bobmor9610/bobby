# Customer-paid installation orders (design)

Status: draft for owner review, 2027-01-01. Owner approved approach B in chat on 2027-01-01.

## 1. Intent

A customer whose order is delivery only (usually a Zamil delivery order) sometimes asks RentIT
to install the units. Today there is no clean way to do that: the delivery order belongs to the
provider, its date and scope are fixed, and nobody can price, collect and invoice the
installation inside the system. The owner wants the system to issue an installation order "with
expanded options" that the customer pays for directly.

Owner answers (2027-01-01, in chat):

- The customer pays directly, not Zamil.
- The installation may cover part or all of the delivered units.
- It may be on a different date from the delivery.
- Extra works (removing an old unit, longer copper, a wall hole, a bracket) are common, and are
  sometimes sold on their own, separate from a normal installation.
- Payment: every method (cash, transfer, payment link), always before installation.
- The company issues an invoice to the customer.
- Prices come from a list the company keeps, but they may change.
- Zamil agrees; the customer portal covers installation orders only.

Success: customer service can turn "the customer wants installation" into a priced, paid,
scheduled installation order in minutes, the technician cannot start before payment is verified,
the accountant sees the money and the invoice reference, and the finished order gets the normal
certificate and portal like any installation order.

## 2. Goals, non-goals, anti-goals

Goals

- Create a customer-paid installation order from a delivery order (copying customer, phone,
  address, unit types) or from scratch.
- Choose how many units to install (1..delivered units per type) and a date of its own.
- Price it from the company price list, with extra-work lines, and allow a justified change.
- Block execution until payment is verified; support cash and bank transfer from day one.
- Record the external invoice reference; keep the path open for automatic invoices later.
- Feed the normal assignment, closure, certificate and portal flows.

Non-goals (this design)

- An online payment gateway (payment link). It needs a provider contract (for example Moyasar or
  Tap), its own approval and its own design. The design leaves a slot for it (§6.4).
- Automatic Daftra invoices for individuals. The current Daftra link (D2) writes companies only,
  behind `DAFTRA_WRITES_ENABLED`. Recording the reference is phase 1; automation is later.
- Changing the Zamil delivery order or sending anything to Zamil about the paid installation.

Anti-goals (would make it a failure even if it works)

- A second finance system beside additional works. Money, receipts, refunds, contractor pay and
  invoice references must stay in one ledger.
- A technician starting an unpaid installation.
- A price that changes after the customer paid without a recorded reason and an accountant
  decision.
- A paid installation being counted as a Zamil order in Zamil reports, scoring or closure.

## 3. What exists today (facts checked in the code)

- Service orders: `service_orders` with `closure_policy` in (`provider_otp`, `internal_direct`),
  `source`, manual creation through `POST /api/operations/orders` (`operationsOrderCreate`).
  Delivery-only orders are recognised in the UI by `isDeliveryOnlyTaskOrder` (a delivery or pickup
  date and no installation date).
- Additional works, accounting phase 1 (`20261209*`, live in Production since 2026-12-12 with
  flags on): `aw_requests` per service order with `buyer_kind` `individual | company`, lines
  priced from the accountant's catalog, status machine `pricing_pending ->
  awaiting_customer_confirmation -> awaiting_payment -> ready_to_execute -> execution_reported ->
  execution_approved -> closed` plus cancellations and refunds. List price goes straight to
  payment; a discount or custom item goes to the accountant. Prices lock on receipt verification.
  Collection: technician cash (`fin_record_contractor_collection` then remittance) or direct
  transfer (`fin_verify_direct_transfer`). Invoices: `aw_record_external_invoice`; an individual
  request closes only with a verified receipt. Contractor pay is net of VAT (`net_of_vat_v1`).
- `aw_submit_request` accepts only a technician actor today.
- Customer order access link and installation certificate QR exist (#205, #213); portal flag off.

## 4. Approaches

A. Extra lines on the delivery order itself (additional works only). Fastest, but everything stays
   tied to the delivery order's date, technician and provider closure, so a later date, a partial
   installation or a separate visit does not fit. Rejected.

B. (chosen) A new installation service order linked to its source order, priced and paid through
   the existing additional works ledger. It reuses tested money handling and the normal order
   flow; the new work is the link, office-side creation, the pay-before-start gate and the price
   list items for installation.

C. A separate module with its own prices and payments. Most freedom, but duplicates the finance
   ledger and the order flow. Rejected by the anti-goal in §2.

## 5. Design

### 5.1 The order

- A new service order with `source = 'customer_paid'`, `closure_policy = 'internal_direct'`,
  `delivery_type = 'none'`, its own `preferred_date`, and a nullable `source_service_order_id`
  (foreign key to `service_orders`, on delete restrict). It carries its own unit lines (type and
  quantity).
- From a source order: customer name, phones, city, district, address and map link are copied
  (editable); unit types are offered with the delivered quantity as the maximum. Several paid
  orders per source are allowed while their quantities per type do not exceed what was delivered.
- From scratch: the same form without a source (a walk-in customer, or extras only).
- "Extras only" is allowed: an order with no installation line and at least one extra line.
- It never enters Zamil sync, Zamil closure, Zamil scoring or provider reports.

### 5.2 Who does what

- Create and price: customer service and operations manager (and admin).
- Approve a changed price: accountant (existing pricing decision).
- Collect: technician (cash before starting) or accountant (verifies a transfer).
- Execute: the assigned technician, through the normal workspace, only when payment is verified.
- Record the invoice reference and close the money side: accountant.

### 5.3 Prices

- The additional works catalog gains installation items: installation per unit type (split,
  window, and the other types in use), plus the extras the owner listed (removal of an old unit,
  copper per metre beyond the included length, wall hole, bracket). The accountant maintains them
  with the existing catalog screen; catalog versions already exist.
- The price on an order is a snapshot of the catalog at creation. Later catalog changes do not
  change existing orders.
- List price: the order goes straight to "awaiting payment". Any change (discount, higher price,
  custom line) needs a reason and goes to the accountant first, exactly like today.
- After payment is verified the price is locked (existing rule); a later change is a quantity
  correction with refund or extra charge through the existing commands.

### 5.4 Payment before installation

- The order can be scheduled and assigned while unpaid, but the technician workspace shows
  "waiting for payment" and refuses to start work (the start and completion commands check the
  linked request is `ready_to_execute` or later).
- Cash: the technician records the collection on arrival before starting; that moves the request
  to `ready_to_execute` as today, and the money follows the existing custody and remittance path.
- Transfer: the customer transfers beforehand; the accountant verifies it against the bank line.
- Payment link: later (§6.4).
- Cancellation before payment: nothing to refund. After payment: the existing refund flow.

### 5.5 Invoice

- Phase 1: the accountant issues the invoice in Daftra and records its number with
  `aw_record_external_invoice`; an individual order closes with a verified receipt as today.
- Later: automatic Daftra invoice for individuals (extends D2; separate approval).

### 5.6 After installation

- Closure is internal (`internal_direct`), with the normal photos and checks.
- An order with an installation line gets the installation certificate and its QR, and enters the
  customer portal when the portal is enabled. An extras-only order gets neither.

### 5.7 Screens (short)

- Source order page: a button «طلب تركيب مدفوع» for delivery orders.
- New order form: customer, units per type (with the delivered maximum), date, extras from the
  price list, live total with VAT, payment method expected.
- Order page: payment state, price lines, invoice reference, link to the source order (and the
  source order shows its paid orders).
- Technician: a clear «بانتظار الدفع» state, and the cash collection step before «بدء العمل».
- Accountant: these orders appear in the existing additional works queues, labelled.

## 6. Decisions made by the builder (marked as Claude's calls, owner may change)

1. The money ledger is the existing additional works ledger; the new order owns one request with
   `buyer_kind = 'individual'` by default (`company` allowed for a company customer, then the
   existing company approval path applies).
2. List prices need no accountant step; only changes do (matches the existing rule).
3. Office staff can submit the request (today only a technician can): a new office-side submit
   command with the same validation, not a change to the technician one.
4. Payment link: a slot for a third method `payment_link`, disabled until a provider is chosen.
5. (Replaced by owner answer 1 in §10.)
6. Several paid orders per source order, capped by delivered quantity per type.
7. The additional works request needs a technician and a contractor (`not null`); the office
   submit binds them when the order is assigned, and the price can be shown to the customer as a
   quote before that.
8. After a price change the accountant decides, and customer service (not the technician)
   records the customer's acceptance for an office-created order.
9. A higher-than-list price is entered as a custom line with a reason.
10. Customer-paid orders are excluded from installation accruals (`inst_capture_accruals`), so
    they are never paid twice or claimed against a provider (pending the owner's answer on
    contractor pay, §10).

## 10. Owner answers (2027-01-01, «موافق على توصياتك»)

1. Contractor pay: the normal per-unit installation pay rule (`installation_price_rules`, side
   `pay`) for installation lines, and the full net of VAT for extra lines only. So customer-paid
   orders are not excluded from installation pay: the pay side comes from the installation rules,
   the claim side (provider billing) never applies to them, and the additional works payable
   covers the extra lines only. This replaces call 5 and refines call 10 in §6.
2. Phase 1 is for individual customers only. Company customers come later with their own design;
   call 1 in §6 is narrowed accordingly.
3. A paid order can be created only from a delivery order that is completed, capped by the units
   actually delivered per type (or from scratch, with no cap).
