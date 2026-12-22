import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { AW_V2_RPC, COPPER_RPC, DAFTRA_RPC, FINANCE_RPC, INSTALLATION_RPC, buildRpcBody } from "../src/db/awFinanceRpc.js";

const dir = new URL("../../supabase/migrations/", import.meta.url);
const names = (await readdir(dir)).filter((n) => /^202612(09|12|16|17|18|19|23)\d{6}_(aw|fin|installation|daftra|customer)_/.test(n)).sort();
const sql = (await Promise.all(names.map((n) => readFile(new URL(n, dir), "utf8")))).join("\n");
const snake = (name) => name.replace(/[A-Z]/g, (letter) => `_${letter.toLowerCase()}`);

// Ordered p_* argument names of `create or replace function public.<fn>(...)`. A later migration may redefine a
// function (CREATE OR REPLACE), but only with the identical parameter list: every definition must agree.
function parameterList(text, open) {
  let depth = 0;
  let end = open;
  for (; end < text.length; end += 1) {
    if (text[end] === "(") depth += 1;
    if (text[end] === ")" && --depth === 0) break;
  }
  const inner = text.slice(open + 1, end);
  const parts = [];
  let level = 0;
  let current = "";
  for (const ch of inner) {
    if (ch === "(") level += 1;
    if (ch === ")") level -= 1;
    if (ch === "," && level === 0) { parts.push(current); current = ""; } else current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts.map(normalizeParameter);
}

// "<name> <full type>", lower-cased, with any default dropped and the spacing of the type normalised, so that
// "double precision", "numeric(12, 2)" and "timestamp with time zone" are compared whole.
function normalizeParameter(part) {
  const text = part.trim().toLowerCase().replace(/\s+(default\b|=).*$/s, "");
  const [name, ...type] = text.split(/\s+/);
  return [name, type.join(" ").replace(/\s*([(),])\s*/g, "$1").replace(/,/g, ", ")].join(" ");
}

export function signatureIn(text, fn) {
  const header = `create or replace function public.${fn}(`;
  const lists = [];
  for (let start = text.indexOf(header); start >= 0; start = text.indexOf(header, start + 1)) {
    lists.push(parameterList(text, start + header.length - 1));
  }
  assert.ok(lists.length > 0, `${fn} is not defined in the accounting migrations`);
  for (const list of lists.slice(1)) assert.deepEqual(list, lists[0], `${fn} is redefined with another parameter list`);
  return lists[0].map((param) => param.split(" ")[0]);
}

const signature = (fn) => signatureIn(sql, fn);

const groups = [["awV2", AW_V2_RPC], ["finance", FINANCE_RPC], ["installation", INSTALLATION_RPC], ["copper", COPPER_RPC], ["daftra", DAFTRA_RPC]];

test("every adapter method maps onto its RPC parameter names in SQL order", () => {
  for (const [group, specs] of groups) {
    for (const [method, spec] of Object.entries(specs)) {
      const body = buildRpcBody(spec, Object.fromEntries(spec.params.map((name) => [name, 1])));
      assert.deepEqual(Object.keys(body), signature(spec.fn), `${group}.${method} -> ${spec.fn}`);
      assert.deepEqual(spec.params.map((p) => `p_${snake(p)}`), signature(spec.fn));
    }
  }
});

test("no two adapter methods share an RPC and the method sets are exact", () => {
  const fns = groups.flatMap(([, specs]) => Object.values(specs).map((spec) => spec.fn));
  assert.equal(new Set(fns).size, fns.length);
  assert.deepEqual(Object.keys(AW_V2_RPC).sort(), ["quoteContext", "submit", "confirmCustomerPrice", "decidePricing", "assignBuyer", "recordCompanyApproval", "requestCancellation", "declineCancellation", "cancel", "collect", "verifyDirectTransfer", "reportExecution", "reviewExecution", "recordExternalInvoice", "recordQuantityCorrection", "close", "recordRefundProof", "list", "counts", "get", "orderSummary", "contractorStatement"].sort());
  assert.deepEqual(Object.keys(INSTALLATION_RPC).sort(), ["captureAccruals", "saveEntitySource", "createPriceRule", "updatePriceRule", "approveAccruals", "setManualPrice", "exceptionGroups",
    "prepareClaimDrafts", "setClaimCycle", "issueClaimStatement", "issueClaimCorrection", "recordClaimInvoice", "recordClaimDelivery",
    "readClaimStatement", "readClaimOverview", "saveBankProfile", "importBankStatement", "assignBankTransaction", "allocateCollection",
    "recordLineAdjustment", "suggestCollectionMatches", "autoMatchCollections", "readStatementCollection", "readOpenReceipts", "readBankImports",
    "prepareSettlementDrafts", "setSettlementCycle", "reserveSettlement", "confirmSettlementTransfer", "cancelSettlement", "recordDeduction",
    "decideDeduction", "adjustDeduction", "releasePay", "readSettlement", "readContractorPay", "readSettlementOverview",
    "readSettings", "saveSettings", "listPriceRules", "listAccruals", "readLookups", "readExceptionBox", "readSummary", "previewPriceRule"].sort());
  assert.deepEqual(Object.keys(COPPER_RPC).sort(), ["recordPreflight", "recordClaim", "cancelClaim", "submitClaim", "recordDecision", "finalizeClaim", "readClaims",
    "readClaim", "readTechnicianClaims", "createInvoice", "recordInvoiceNumber", "cancelInvoice", "readInvoices", "readInvoice"].sort());
  assert.deepEqual(Object.keys(DAFTRA_RPC).sort(), ["startPull", "ingestClients", "finishPull", "applyMatching", "readStatus", "readQueue", "decideLink", "createAccount", "claimOutbox", "recordOutbox", "identityCheckTargets", "identityCheckRecord"].sort());
  assert.deepEqual(Object.keys(FINANCE_RPC).sort(), ["saveSupplierProfile", "readSupplierProfile", "saveSettings", "readSettings", "saveCustomerAccount", "saveCustomerBranch", "listCustomerAccounts", "customerStatement", "openInvoices", "readIdentity", "approveIdentity", "retryIdentityWrite", "attachFile", "recordBankTransaction", "listBankTransactions", "remittanceCandidates", "matchRemittance", "allocate", "listRefunds", "verifyContractorRefund", "executeCompanyRefund", "approveCreditRefund", "listPayables", "listBatches", "createBatch", "confirmBatch", "cancelBatch", "listReceivables", "recordInstallationOffset", "reconciliation", "invariants", "claimAlerts", "knownFileKeys"].sort());
});

test("signature() accepts a redefinition only with the identical parameter list", () => {
  const one = "create or replace function public.f(p_a bigint, p_b numeric(12,2))\nreturns jsonb";
  assert.deepEqual(signatureIn(`${one}\n${one}`, "f"), ["p_a", "p_b"]);
  assert.throws(() => signatureIn(`${one}\ncreate or replace function public.f(p_a bigint, p_c numeric(12,2))`, "f"), /another parameter list/);
  assert.throws(() => signatureIn(`${one}\ncreate or replace function public.f(p_a bigint)`, "f"), /another parameter list/);
  assert.throws(() => signatureIn(`${one}\ncreate or replace function public.f(p_a integer, p_b numeric(12,2))`, "f"), /another parameter list/);
  assert.throws(() => signatureIn(one, "g"), /is not defined/);
});

test("signature() compares the full parameter type, multi-word and spaced types included", () => {
  const wide = "create or replace function public.f(p_a double precision, p_b numeric(12, 2), p_c timestamp with time zone default now())";
  assert.deepEqual(signatureIn(wide, "f"), ["p_a", "p_b", "p_c"]);
  // Same types written with other spacing or case, and a different default, are the same parameter list.
  assert.deepEqual(signatureIn(`${wide}\ncreate or replace function public.f(p_a  DOUBLE PRECISION, p_b numeric(12,2), p_c timestamp with time zone = null)`, "f"), ["p_a", "p_b", "p_c"]);
  assert.throws(() => signatureIn(`${wide}\ncreate or replace function public.f(p_a double, p_b numeric(12, 2), p_c timestamp with time zone)`, "f"), /another parameter list/);
  assert.throws(() => signatureIn(`${wide}\ncreate or replace function public.f(p_a double precision, p_b numeric(14, 2), p_c timestamp with time zone)`, "f"), /another parameter list/);
  assert.throws(() => signatureIn(`${wide}\ncreate or replace function public.f(p_a double precision, p_b numeric(12, 2), p_c timestamp without time zone)`, "f"), /another parameter list/);
});

test("claimAlerts maps onto fin_claim_accountant_alerts(p_limit)", () => {
  assert.equal(FINANCE_RPC.claimAlerts.fn, "fin_claim_accountant_alerts");
  assert.deepEqual(signature("fin_claim_accountant_alerts"), ["p_limit"]);
  assert.deepEqual(buildRpcBody(FINANCE_RPC.claimAlerts, { limit: 50 }), { p_limit: 50 });
});

test("knownFileKeys maps onto fin_read_known_file_keys(p_keys)", () => {
  assert.equal(FINANCE_RPC.knownFileKeys.fn, "fin_read_known_file_keys");
  assert.deepEqual(buildRpcBody(FINANCE_RPC.knownFileKeys, { keys: ["finance/a"] }), { p_keys: ["finance/a"] });
});

test("the follow-up reads redefine spec reads with their parameter lists and add the paged receivables read", () => {
  assert.deepEqual(signature("fin_read_customer_statement"), ["p_account_id", "p_branch_id"]);
  assert.deepEqual(signature("aw_read_order_summary"), ["p_service_order_id"]);
  assert.deepEqual(signature("fin_batch_json"), ["p_batch_id"]);
  assert.deepEqual(signature("fin_read_receivables"), ["p_contractor_technician_id", "p_open_only"]);
  assert.deepEqual(signature("fin_read_receivables_page"), ["p_contractor_technician_id", "p_open_only", "p_cursor_id", "p_limit"]);
  assert.deepEqual(signature("fin_read_known_file_keys"), ["p_keys"]);
});

test("declineCancellation matches aw_decline_cancellation", () => {
  assert.equal(AW_V2_RPC.declineCancellation.fn, "aw_decline_cancellation");
  assert.deepEqual(signature("aw_decline_cancellation"), ["p_request_id", "p_expected_version", "p_reason", "p_idempotency_key", "p_fingerprint", "p_actor_user_id", "p_worker_request_id"]);
});

test("worker request id defaults to an empty string and unknown arguments are not forwarded", () => {
  const body = buildRpcBody(AW_V2_RPC.close, { requestId: 1, expectedVersion: 2, idempotencyKey: "k", fingerprint: "f", actorUserId: 3, extra: "x" });
  assert.equal(body.p_worker_request_id, "");
  assert.equal(body.p_extra, undefined);
  assert.equal(body.p_request_id, 1);
});

test("adapter groups are wired after schoolOperations and keep the SQLSTATE", async () => {
  const source = await readFile(new URL("../src/db/supabaseAdapter.js", import.meta.url), "utf8");
  const school = source.indexOf("    schoolOperations: {");
  const aw = source.indexOf("    awV2: ");
  const fin = source.indexOf("    finance: {");
  const exec = source.indexOf("    projectExecution: {");
  assert.ok(school > 0 && aw > school && fin > aw && exec > fin, "awV2/finance must sit between schoolOperations and projectExecution");
  const { createSupabaseDatabaseAdapter } = await import("../src/db/supabaseAdapter.js");
  const calls = [];
  const fetchStub = async (url, init) => {
    calls.push({ url: decodeURIComponent(String(url)), body: init?.body });
    if (String(url).includes("rpc/aw_close_request")) return new Response(JSON.stringify({ code: "55P03", message: "AW_REQUEST_BUSY lock" }), { status: 500, headers: { "content-type": "application/json" } });
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const original = globalThis.fetch;
  globalThis.fetch = fetchStub;
  try {
    const db = createSupabaseDatabaseAdapter({ SUPABASE_URL: "https://example.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" });
    assert.deepEqual(await db.awV2.counts(), { ok: true });
    assert.match(calls[0].url, /\/rest\/v1\/rpc\/aw_read_queue_counts$/);
    await assert.rejects(() => db.awV2.close({ requestId: 1, expectedVersion: 1 }), (error) => error.code === "55P03");
    assert.equal(await db.finance.getFile(0), null);
    assert.deepEqual(await db.finance.getFile(5), null);
    assert.match(calls.at(-1).url, /finance_files\?.*id=eq\.5/);
    // Copper A: the copper store posts to its RPC; a cancel never forwards an idempotency key.
    await db.copper.cancelInvoice({ invoiceId: 9, expectedVersion: 1, reason: "wrong claims", idempotencyKey: "k", fingerprint: "f", actorUserId: 3 });
    assert.match(calls.at(-1).url, /\/rest\/v1\/rpc\/inst_cancel_copper_invoice$/);
    assert.deepEqual(JSON.parse(calls.at(-1).body), { p_invoice_id: 9, p_expected_version: 1, p_reason: "wrong claims", p_actor_user_id: 3 });
  } finally {
    globalThis.fetch = original;
  }
});
