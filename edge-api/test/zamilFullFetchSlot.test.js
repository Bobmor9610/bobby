import assert from "node:assert/strict";
import { it } from "node:test";
import { createZamilFullFetchSlot } from "../../scripts/zamil-full-fetch-slot.mjs";

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

it("keeps the import loop free while Full fetches and invalidates its snapshot after Smart starts", async () => {
  const slot = createZamilFullFetchSlot();
  let finishFetch;
  slot.start({ id: "full", captureId: "17" }, { mode: "full" }, () => new Promise(resolve => { finishFetch = resolve; }));
  await nextTurn();
  assert.equal(slot.runId, "full");
  assert.equal(slot.takeReady(), null);
  assert.throws(() => slot.start({ id: "another" }, {}, async () => {}), /already pending/);
  assert.equal(slot.supersede().captureId, "17");
  assert.equal(slot.supersede(), null);
  finishFetch({ orders: [{ woId: "42" }] });
  await nextTurn();
  assert.equal(slot.takeReady().superseded, true);
  assert.equal(slot.takeReady(), null);
});

it("hands off a ready result once and captures fetch failures", async () => {
  const slot = createZamilFullFetchSlot();
  const value = { orders: [] };
  slot.start({ id: "full" }, {}, async () => value);
  await nextTurn();
  assert.equal(slot.takeReady().result.value, value);
  assert.equal(slot.runId, "");
  const error = new Error("deadline exceeded");
  slot.start({ id: "failed" }, {}, async () => { throw error; });
  await nextTurn();
  assert.equal(slot.takeReady().result.error, error);
});
