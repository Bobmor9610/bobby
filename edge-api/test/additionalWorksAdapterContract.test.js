import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

// PostgREST resolves an RPC by its exact named parameters, so a drift between
// the adapter payload and the SQL signature fails only at runtime. Pin both.
const adapterUrl = new URL("../src/db/supabaseAdapter.js", import.meta.url);
const migrationUrl = new URL("../../supabase/migrations/20261111140000_additional_works_commands.sql", import.meta.url);

function sqlParameters(sql, name) {
  const start = sql.indexOf(`create or replace function public.${name}(`);
  assert.notEqual(start, -1, `${name} exists`);
  const open = sql.indexOf("(", start);
  let depth = 0;
  let close = open;
  for (; close < sql.length; close += 1) {
    if (sql[close] === "(") depth += 1;
    if (sql[close] === ")" && --depth === 0) break;
  }
  return [...sql.slice(open + 1, close).matchAll(/\b(p_[a-z_]+)\b/g)].map((match) => match[1]).sort();
}

test("additional-works adapter payloads match the SQL function signatures exactly", async () => {
  const [adapter, sql] = await Promise.all([readFile(adapterUrl, "utf8"), readFile(migrationUrl, "utf8")]);
  const start = adapter.indexOf("additionalWorks: {");
  const end = adapter.indexOf("schoolOperations: {", start);
  const block = adapter.slice(start, end);
  const calls = [...block.matchAll(/request\("rpc\/([a-z_]+)",\s*\{\s*method: "POST",\s*body: (\{[\s\S]*?\}),?\s*\}\)\)\.body/g)];
  assert.equal(calls.length, 9, "every additional-works RPC call is checked");
  for (const [, rpc, body] of calls) {
    const sent = [...new Set([...body.matchAll(/\b(p_[a-z_]+)\s*:/g)].map((match) => match[1]))].sort();
    assert.deepEqual(sent, sqlParameters(sql, rpc), rpc);
  }
});
