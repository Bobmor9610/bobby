import assert from "node:assert/strict";
import test from "node:test";
import {
  FINANCE_FILE_DELETE_LIMIT,
  FINANCE_FILE_KEY_PATTERN,
  FINANCE_FILE_LIST_PAGES,
  FINANCE_FILE_MIN_AGE_MS,
  cleanupOrphanFinanceFiles,
} from "../src/services/awFinanceFileCleanup.js";

const NOW = Date.parse("2026-12-09T00:02:00Z"); // 03:02 Riyadh
const DAY = 24 * 60 * 60 * 1000;
const OLD = NOW - DAY - 60 * 1000;

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const sha = (n) => n.toString(16).padStart(64, "0");
const financeKey = (n, { purpose = "bank_proof", user = 12, ext = "pdf" } = {}) => `finance/${purpose}/${user}/${uuid(n)}/${sha(n)}.${ext}`;

// R2 binding double: list() pages through the keys in key order with a numeric cursor, as the real binding
// pages with an opaque one; head() and delete() act on the same store.
function fakeBucket(objects, { pageSize = 1000, head, list, remove } = {}) {
  const store = new Map(objects.map((o) => [o.key, { key: o.key, etag: o.etag ?? `etag-${o.key.length}-${o.key.slice(-8)}`, uploaded: new Date(o.uploaded ?? OLD) }]));
  const calls = [];
  const bucket = {
    async list(options = {}) {
      calls.push(["list", { ...options }]);
      if (list) await list(options);
      const keys = [...store.keys()].filter((k) => k.startsWith(options.prefix || "")).sort();
      const start = options.cursor ? Number(options.cursor) : 0;
      const end = start + Math.min(options.limit ?? 1000, pageSize);
      const truncated = end < keys.length;
      return { objects: keys.slice(start, end).map((k) => ({ ...store.get(k) })), truncated, ...(truncated ? { cursor: String(end) } : {}), delimitedPrefixes: [] };
    },
    async head(key) {
      calls.push(["head", key]);
      if (head) { const replaced = await head(key, store); if (replaced !== undefined) return replaced; }
      const object = store.get(key);
      return object ? { ...object } : null;
    },
    async delete(key) {
      calls.push(["delete", key]);
      if (remove) await remove(key);
      store.delete(key);
    },
  };
  return { bucket, calls, store };
}

function fakeFinance(known = () => []) {
  const calls = [];
  const finance = {
    async knownFileKeys(args) {
      calls.push(args);
      const keys = await known(args.keys);
      return { keys };
    },
  };
  return { finance, calls };
}

function recordingLogger() {
  const lines = [];
  return { lines, info: (...a) => lines.push(["info", ...a]), warn: (...a) => lines.push(["warn", ...a]), error: (...a) => lines.push(["error", ...a]) };
}

const deleted = (calls) => calls.filter(([op]) => op === "delete").map(([, key]) => key);
const headed = (calls) => calls.filter(([op]) => op === "head").map(([, key]) => key);

test("the key pattern is the finance_files.object_key check, limited to the four stored purposes", () => {
  for (const purpose of ["company_approval", "bank_proof", "refund_proof", "offset_proof"]) {
    for (const ext of ["jpg", "png", "webp", "pdf"]) assert.ok(FINANCE_FILE_KEY_PATTERN.test(financeKey(1, { purpose, ext })), `${purpose} ${ext}`);
  }
  const rejected = [
    financeKey(1, { purpose: "other_proof" }),
    financeKey(1, { ext: "gif" }),
    financeKey(1, { user: "x1" }),
    financeKey(1).toUpperCase(),
    `${financeKey(1)}.pdf`,
    `x${financeKey(1)}`,
    financeKey(1).replace("/12/", "/12/extra/"),
    `finance/bank_proof/12/${uuid(1)}/${sha(1).slice(1)}.pdf`,
    "finance/bank_proof/readme.txt",
    "photos/bank_proof/12/a.pdf",
  ];
  for (const key of rejected) assert.equal(FINANCE_FILE_KEY_PATTERN.test(key), false, key);
  assert.equal(FINANCE_FILE_DELETE_LIMIT, 200);
  assert.equal(FINANCE_FILE_LIST_PAGES, 10);
  assert.equal(FINANCE_FILE_MIN_AGE_MS, DAY);
});

test("an orphan finance file older than 24 h is re-checked with head and deleted; a rerun is a no-op", async () => {
  const orphan = financeKey(1);
  const { bucket, calls, store } = fakeBucket([{ key: orphan }]);
  const { finance, calls: sql } = fakeFinance();
  const logger = recordingLogger();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger });
  assert.deepEqual(calls, [["list", { prefix: "finance/", limit: 1000 }], ["head", orphan], ["delete", orphan]]);
  assert.deepEqual(sql, [{ keys: [orphan] }]);
  assert.equal(store.has(orphan), false);
  assert.deepEqual(result, { status: "done", listed: 1, candidates: 1, known: 0, deleted: 1, skipped: 0, truncated: false, capped: false });

  const again = fakeFinance();
  const rerun = await cleanupOrphanFinanceFiles({ bucket, finance: again.finance, now: NOW, logger: recordingLogger() });
  assert.deepEqual(again.calls, []);
  assert.deepEqual(rerun, { status: "done", listed: 0, candidates: 0, known: 0, deleted: 0, skipped: 0, truncated: false, capped: false });
});

test("keys that do not match the stored pattern are never sent to SQL, re-checked or deleted", async () => {
  const strangers = [
    "finance/readme.txt",
    "finance/bank_proof/12/not-a-uuid/abc.pdf",
    financeKey(2, { purpose: "unknown_proof" }),
    financeKey(3, { ext: "exe" }),
    `${financeKey(4)}.bak`,
    financeKey(5).replace("/12/", "/12/nested/"),
    "photos/2026/12/a.jpg",
    "additional-works/1/2/a.jpg",
  ];
  const { bucket, calls, store } = fakeBucket(strangers.map((key) => ({ key })));
  const { finance, calls: sql } = fakeFinance();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger: recordingLogger() });
  assert.deepEqual(sql, []);
  assert.deepEqual(headed(calls), []);
  assert.deepEqual(deleted(calls), []);
  assert.equal(store.size, strangers.length);
  assert.equal(result.listed, 6); // the two keys outside finance/ are not even listed
  assert.equal(result.candidates, 0);
});

test("objects 24 h old or younger, or with an unreadable upload time or etag, are kept", async () => {
  const young = [
    { key: financeKey(1), uploaded: NOW },
    { key: financeKey(2), uploaded: NOW - DAY + 1000 },
    { key: financeKey(3), uploaded: NOW - DAY },
    { key: financeKey(4), uploaded: NOW + 60 * 1000 }, // clock skew: future upload time
    { key: financeKey(5), uploaded: "not a date" },
    { key: financeKey(6), etag: "" },
  ];
  const old = financeKey(7);
  const { bucket, calls } = fakeBucket([...young, { key: old, uploaded: NOW - DAY - 1000 }]);
  const { finance, calls: sql } = fakeFinance();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger: recordingLogger() });
  assert.deepEqual(sql, [{ keys: [old] }]);
  assert.deepEqual(deleted(calls), [old]);
  assert.equal(result.candidates, 1);
});

test("keys that have a finance_files row are never re-checked or deleted", async () => {
  const keys = [1, 2, 3, 4].map((n) => financeKey(n));
  const { bucket, calls, store } = fakeBucket(keys.map((key) => ({ key })));
  const { finance } = fakeFinance(() => [keys[0], keys[2]]);
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger: recordingLogger() });
  assert.deepEqual(headed(calls), [keys[1], keys[3]]);
  assert.deepEqual(deleted(calls), [keys[1], keys[3]]);
  assert.ok(store.has(keys[0]) && store.has(keys[2]));
  assert.deepEqual(result, { status: "done", listed: 4, candidates: 4, known: 2, deleted: 2, skipped: 0, truncated: false, capped: false });
});

test("at most 200 objects are deleted per run; the rest wait for the next night", async () => {
  const keys = Array.from({ length: 250 }, (_, i) => financeKey(i + 1));
  const { bucket, calls, store } = fakeBucket(keys.map((key) => ({ key })));
  const { finance } = fakeFinance();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger: recordingLogger() });
  assert.equal(deleted(calls).length, 200);
  assert.equal(headed(calls).length, 200);
  assert.equal(store.size, 50);
  assert.equal(result.deleted, 200);
  assert.equal(result.capped, true);
});

test("skipped re-checks do not count towards the 200 cap", async () => {
  const keys = Array.from({ length: 205 }, (_, i) => financeKey(i + 1));
  const gone = new Set(keys.slice(0, 5));
  const { bucket, calls } = fakeBucket(keys.map((key) => ({ key })), { head: (key) => (gone.has(key) ? null : undefined) });
  const { finance } = fakeFinance();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger: recordingLogger() });
  assert.equal(deleted(calls).length, 200);
  assert.equal(result.skipped, 5);
  assert.equal(result.capped, false);
});

for (const [name, known] of [
  ["throws", () => { throw Object.assign(new Error("Supabase rpc/fin_read_known_file_keys read failed: finance/bank_proof/12/..."), { code: "57014", status: 500 }); }],
  ["returns no keys array", () => null],
  ["returns a non-string key", () => [42]],
]) {
  test(`when the known-keys read ${name}, nothing is deleted in that run`, async () => {
    const keys = [1, 2, 3].map((n) => financeKey(n));
    const { bucket, calls, store } = fakeBucket(keys.map((key) => ({ key })), { pageSize: 2 });
    let call = 0;
    // The first page succeeds (no known keys); the second page fails. Nothing from either page may be deleted.
    const { finance } = fakeFinance(async () => { call += 1; return call === 1 ? [] : known(); });
    const logger = recordingLogger();
    const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger });
    assert.deepEqual(headed(calls), []);
    assert.deepEqual(deleted(calls), []);
    assert.equal(store.size, 3);
    assert.equal(result.status, "known_keys_error");
    assert.equal(result.deleted, 0);
    const text = JSON.stringify(logger.lines);
    assert.doesNotMatch(text, /finance\//);
    assert.doesNotMatch(text, /Supabase rpc/);
  });
}

test("an object that vanished, or whose etag or upload time changed, between list and delete is skipped", async () => {
  const keys = [1, 2, 3, 4].map((n) => financeKey(n));
  const changes = {
    [keys[0]]: () => null,
    [keys[1]]: (key, store) => ({ ...store.get(key), etag: "rewritten" }),
    [keys[2]]: (key, store) => ({ ...store.get(key), uploaded: new Date(NOW - 1000) }),
  };
  const { bucket, calls, store } = fakeBucket(keys.map((key) => ({ key })), { head: (key, s) => changes[key]?.(key, s) });
  const { finance } = fakeFinance();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger: recordingLogger() });
  assert.deepEqual(headed(calls), keys);
  assert.deepEqual(deleted(calls), [keys[3]]);
  assert.ok(store.has(keys[1]) && store.has(keys[2]));
  assert.equal(result.skipped, 3);
  assert.equal(result.deleted, 1);
});

test("the listing follows the cursor, asks SQL once per page, and stops after 10 pages", async () => {
  const keys = Array.from({ length: 7 }, (_, i) => financeKey(i + 1));
  const small = fakeBucket(keys.map((key) => ({ key })), { pageSize: 3 });
  const sqlSmall = fakeFinance();
  const done = await cleanupOrphanFinanceFiles({ bucket: small.bucket, finance: sqlSmall.finance, now: NOW, logger: recordingLogger() });
  assert.deepEqual(small.calls.filter(([op]) => op === "list").map(([, o]) => o), [
    { prefix: "finance/", limit: 1000 },
    { prefix: "finance/", limit: 1000, cursor: "3" },
    { prefix: "finance/", limit: 1000, cursor: "6" },
  ]);
  assert.deepEqual(sqlSmall.calls.map((c) => c.keys.length), [3, 3, 1]);
  assert.equal(done.deleted, 7);
  assert.equal(done.truncated, false);

  const many = Array.from({ length: 25 }, (_, i) => financeKey(i + 1));
  const big = fakeBucket(many.map((key) => ({ key })), { pageSize: 2 });
  const sqlBig = fakeFinance();
  const logger = recordingLogger();
  const capped = await cleanupOrphanFinanceFiles({ bucket: big.bucket, finance: sqlBig.finance, now: NOW, logger });
  assert.equal(big.calls.filter(([op]) => op === "list").length, 10);
  assert.equal(capped.listed, 20);
  assert.equal(capped.truncated, true);
  assert.equal(capped.deleted, 20);
  assert.ok(big.store.has(many[24]));
  assert.deepEqual(logger.lines.at(-1)[2], capped);
});

test("an R2 list error deletes nothing and does not throw", async () => {
  const keys = [1, 2, 3].map((n) => financeKey(n));
  let lists = 0;
  const { bucket, calls } = fakeBucket(keys.map((key) => ({ key })), { pageSize: 2, list: () => { lists += 1; if (lists === 2) throw new Error(`list failed near ${keys[2]}`); } });
  const { finance } = fakeFinance();
  const logger = recordingLogger();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger });
  assert.equal(result.status, "r2_error");
  assert.deepEqual(deleted(calls), []);
  assert.doesNotMatch(JSON.stringify(logger.lines), /finance\//);
});

test("an R2 head or delete error stops the run without throwing", async () => {
  const keys = [1, 2, 3].map((n) => financeKey(n));
  const failingHead = fakeBucket(keys.map((key) => ({ key })), { head: (key) => { if (key === keys[1]) throw new Error(`head ${key}`); } });
  const one = await cleanupOrphanFinanceFiles({ bucket: failingHead.bucket, finance: fakeFinance().finance, now: NOW, logger: recordingLogger() });
  assert.deepEqual(deleted(failingHead.calls), [keys[0]]);
  assert.equal(one.status, "r2_error");
  assert.equal(one.deleted, 1);

  const failingDelete = fakeBucket(keys.map((key) => ({ key })), { remove: (key) => { if (key === keys[0]) throw new Error(`delete ${key}`); } });
  const logger = recordingLogger();
  const two = await cleanupOrphanFinanceFiles({ bucket: failingDelete.bucket, finance: fakeFinance().finance, now: NOW, logger });
  assert.deepEqual(deleted(failingDelete.calls), [keys[0]]);
  assert.equal(two.status, "r2_error");
  assert.equal(two.deleted, 0);
  assert.equal(failingDelete.store.size, 3);
  assert.doesNotMatch(JSON.stringify(logger.lines), /finance\//);
});

test("without a usable R2 binding the cleanup does nothing", async () => {
  for (const bucket of [undefined, null, {}, { list: async () => ({ objects: [] }), head: async () => null }]) {
    const { finance, calls } = fakeFinance();
    const logger = recordingLogger();
    const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger });
    assert.equal(result.status, "no_bucket");
    assert.deepEqual(calls, []);
    assert.deepEqual(logger.lines, []);
  }
});

test("a finished run logs one line of counts and no keys", async () => {
  const keys = [1, 2].map((n) => financeKey(n, { user: 987654 }));
  const { bucket } = fakeBucket(keys.map((key) => ({ key })));
  const { finance } = fakeFinance(() => [keys[0]]);
  const logger = recordingLogger();
  const result = await cleanupOrphanFinanceFiles({ bucket, finance, now: NOW, logger });
  assert.deepEqual(logger.lines, [["info", "AW finance file cleanup", result]]);
  assert.doesNotMatch(JSON.stringify(logger.lines), /finance\/|987654/);
});
