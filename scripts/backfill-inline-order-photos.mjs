#!/usr/bin/env node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { loadEnvFiles } from "./load-env.mjs";

const PRODUCTION_REF = "ebpdlfweiojtqwrragzc";
const DEFAULT_BUCKET = "rentit-files";
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

export function decodeInlinePhoto(value) {
  const match = /^data:(image\/(?:jpeg|png|webp));base64,([A-Za-z0-9+/=\r\n]+)$/i.exec(String(value || ""));
  if (!match) throw new Error("Unsupported inline photo format");
  const contentType = match[1].toLowerCase();
  const bytes = Buffer.from(match[2].replace(/\s/g, ""), "base64");
  if (!bytes.length || bytes.length > MAX_PHOTO_BYTES) throw new Error("Inline photo size is invalid");
  if (!hasExpectedMagicBytes(bytes, contentType)) throw new Error("Inline photo bytes do not match its media type");
  return { bytes, contentType, sha256: sha256(bytes) };
}

export function hasExpectedMagicBytes(bytes, contentType) {
  if (contentType === "image/jpeg") return bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (contentType === "image/png") return bytes.length >= 8 && bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  if (contentType === "image/webp") return bytes.length >= 12 && bytes.subarray(0, 4).toString("ascii") === "RIFF" && bytes.subarray(8, 12).toString("ascii") === "WEBP";
  return false;
}

export function buildObjectKey(row, contentType, digest) {
  const extension = contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
  return `service-photos/legacy-order-${Number(row.order_id)}-photo-${Number(row.id)}-${digest.slice(0, 16)}.${extension}`;
}

export function sha256(value) {
  return crypto.createHash("sha256").update(value).digest("hex");
}

function serviceHeaders(key, extra = {}) {
  return { apikey: key, authorization: `Bearer ${key}`, ...extra };
}

async function expectOk(response, label) {
  if (response.ok) return response;
  const body = (await response.text()).slice(0, 500);
  throw new Error(`${label} failed with HTTP ${response.status}: ${body}`);
}

export async function backfillInlinePhotos({ supabaseUrl, serviceKey, bucket = DEFAULT_BUCKET, apply = false, fetchImpl = fetch }) {
  const baseUrl = String(supabaseUrl || "").replace(/\/+$/, "");
  const ref = new URL(baseUrl).hostname.split(".")[0];
  if (ref !== PRODUCTION_REF) throw new Error(`Refusing unexpected Supabase project: ${ref || "missing"}`);
  if (!serviceKey) throw new Error("A Supabase backend key is required");

  const queryUrl = `${baseUrl}/rest/v1/service_order_photos?select=id,order_id,image_name,image_url,created_at&image_url=like.data%3A*&order=id.asc&limit=500`;
  const query = await expectOk(await fetchImpl(queryUrl, {
    headers: serviceHeaders(serviceKey, { Prefer: "count=exact" }),
  }), "Inline photo query");
  const rows = await query.json();
  const report = { apply, projectRef: ref, bucket, found: rows.length, migrated: 0, skipped: 0, failures: [], photos: [] };

  for (const row of rows) {
    let decoded;
    try {
      decoded = decodeInlinePhoto(row.image_url);
    } catch (error) {
      report.failures.push({ id: row.id, orderId: row.order_id, stage: "decode", error: error.message });
      continue;
    }
    const objectKey = buildObjectKey(row, decoded.contentType, decoded.sha256);
    const publicUrl = `${baseUrl}/storage/v1/object/public/${encodeURIComponent(bucket)}/${objectKey.split("/").map(encodeURIComponent).join("/")}`;
    const photoReport = { id: row.id, orderId: row.order_id, bytes: decoded.bytes.length, sha256: decoded.sha256, objectKey, publicUrl, status: apply ? "pending" : "planned" };
    report.photos.push(photoReport);
    if (!apply) continue;

    const objectUrl = `${baseUrl}/storage/v1/object/${encodeURIComponent(bucket)}/${objectKey.split("/").map(encodeURIComponent).join("/")}`;
    try {
      const upload = await fetchImpl(objectUrl, {
        method: "POST",
        headers: serviceHeaders(serviceKey, { "content-type": decoded.contentType, "x-upsert": "false" }),
        body: decoded.bytes,
      });
      if (!upload.ok && upload.status !== 400 && upload.status !== 409) {
        await expectOk(upload, `Photo ${row.id} upload`);
      }

      const downloaded = await expectOk(await fetchImpl(objectUrl, { headers: serviceHeaders(serviceKey) }), `Photo ${row.id} verification read`);
      const storedBytes = Buffer.from(await downloaded.arrayBuffer());
      if (storedBytes.length !== decoded.bytes.length || sha256(storedBytes) !== decoded.sha256) {
        throw new Error(`Photo ${row.id} storage verification mismatch`);
      }

      const current = await expectOk(await fetchImpl(`${baseUrl}/rest/v1/service_order_photos?select=id,image_url&id=eq.${row.id}&limit=1`, {
        headers: serviceHeaders(serviceKey),
      }), `Photo ${row.id} concurrency check`);
      const currentRows = await current.json();
      if (currentRows.length !== 1 || currentRows[0].image_url !== row.image_url) {
        report.skipped += 1;
        photoReport.status = "skipped-concurrent-change";
        await fetchImpl(objectUrl, { method: "DELETE", headers: serviceHeaders(serviceKey) });
        continue;
      }

      const update = await expectOk(await fetchImpl(`${baseUrl}/rest/v1/service_order_photos?id=eq.${row.id}`, {
        method: "PATCH",
        headers: serviceHeaders(serviceKey, { "content-type": "application/json", Prefer: "return=representation" }),
        body: JSON.stringify({ image_url: publicUrl }),
      }), `Photo ${row.id} row update`);
      const updatedRows = await update.json();
      if (updatedRows.length !== 1 || updatedRows[0].image_url !== publicUrl) throw new Error(`Photo ${row.id} update was not confirmed`);

      report.migrated += 1;
      photoReport.status = "migrated";
    } catch (error) {
      await fetchImpl(objectUrl, { method: "DELETE", headers: serviceHeaders(serviceKey) }).catch(() => undefined);
      photoReport.status = "failed";
      report.failures.push({ id: row.id, orderId: row.order_id, stage: "migration", error: error.message });
    }
  }
  return report;
}

async function main() {
  const apply = process.argv.includes("--apply");
  if (apply && !process.argv.includes("--allow-production")) throw new Error("Production apply requires --allow-production");
  const repoRoot = path.resolve(new URL("..", import.meta.url).pathname);
  loadEnvFiles([path.join(repoRoot, ".env.local"), path.join(repoRoot, ".env"), "/home/bob/rentit/.env.local", "/home/bob/rentit/.env"]);
  const report = await backfillInlinePhotos({
    supabaseUrl: process.env.SUPABASE_URL,
    serviceKey: process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
    bucket: process.env.SUPABASE_STORAGE_S3_BUCKET || DEFAULT_BUCKET,
    apply,
  });
  const outputDir = path.resolve(process.env.BACKFILL_REPORT_DIR || path.join(repoRoot, "backups", "production"));
  fs.mkdirSync(outputDir, { recursive: true, mode: 0o700 });
  const timestamp = new Date().toISOString().replace(/[:.]/g, "-");
  const outputPath = path.join(outputDir, `inline-photo-backfill-${timestamp}.json`);
  fs.writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`, { mode: 0o600 });
  console.log(JSON.stringify({ ok: report.failures.length === 0, apply, found: report.found, migrated: report.migrated, skipped: report.skipped, failures: report.failures.length, outputPath }, null, 2));
  if (report.failures.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  await main().catch((error) => {
    console.error(JSON.stringify({ ok: false, error: error.message }, null, 2));
    process.exit(1);
  });
}
