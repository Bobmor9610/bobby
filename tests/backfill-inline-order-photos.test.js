import assert from "node:assert/strict";
import test from "node:test";
import { backfillInlinePhotos, buildObjectKey, decodeInlinePhoto } from "../scripts/backfill-inline-order-photos.mjs";

test("decodes a supported JPEG data URL and produces a stable storage key", () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x01]);
  const decoded = decodeInlinePhoto(`data:image/jpeg;base64,${jpeg.toString("base64")}`);
  assert.deepEqual(decoded.bytes, jpeg);
  assert.equal(decoded.contentType, "image/jpeg");
  assert.match(decoded.sha256, /^[a-f0-9]{64}$/);
  assert.equal(buildObjectKey({ id: 225, order_id: 14162 }, decoded.contentType, decoded.sha256), `service-photos/legacy-order-14162-photo-225-${decoded.sha256.slice(0, 16)}.jpg`);
});

test("rejects spoofed and unsupported inline content", () => {
  assert.throws(() => decodeInlinePhoto("data:image/jpeg;base64,SGVsbG8="), /do not match/);
  assert.throws(() => decodeInlinePhoto("data:image/svg+xml;base64,PHN2Zz4="), /Unsupported/);
  assert.throws(() => decodeInlinePhoto("https://example.com/photo.jpg"), /Unsupported/);
});

test("uploads, verifies, and replaces an inline row without exposing image bytes in the report", async () => {
  const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xdb, 0x01]);
  const inline = `data:image/jpeg;base64,${jpeg.toString("base64")}`;
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url: String(url), method: options.method || "GET" });
    if (String(url).includes("image_url=like")) return Response.json([{ id: 225, order_id: 14162, image_name: "proof.jpg", image_url: inline }]);
    if (options.method === "POST") return Response.json({ Key: "stored" });
    if (String(url).includes("/storage/v1/object/")) return new Response(jpeg, { status: 200, headers: { "content-type": "image/jpeg" } });
    if (String(url).includes("select=id,image_url")) return Response.json([{ id: 225, image_url: inline }]);
    if (options.method === "PATCH") return Response.json([{ id: 225, image_url: JSON.parse(options.body).image_url }]);
    throw new Error(`Unexpected request: ${options.method || "GET"} ${url}`);
  };

  const report = await backfillInlinePhotos({
    supabaseUrl: "https://ebpdlfweiojtqwrragzc.supabase.co",
    serviceKey: "test-secret",
    apply: true,
    fetchImpl,
  });
  assert.equal(report.migrated, 1);
  assert.equal(report.failures.length, 0);
  assert.equal(JSON.stringify(report).includes(inline), false);
  assert.deepEqual(calls.map((call) => call.method), ["GET", "POST", "GET", "GET", "PATCH"]);
});

test("refuses to run against a non-production project", async () => {
  await assert.rejects(() => backfillInlinePhotos({
    supabaseUrl: "https://vujcasxqmzltfmstijwu.supabase.co",
    serviceKey: "test-secret",
  }), /Refusing unexpected Supabase project/);
});
