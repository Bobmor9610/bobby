import assert from "node:assert/strict";
import fs from "node:fs";
import { describe, it } from "node:test";

const sql = fs.readFileSync(new URL("../../supabase/migrations/20261108170000_service_order_photo_upload_idempotency.sql", import.meta.url), "utf8");
const body = sql.slice(sql.indexOf("create or replace function public.register_service_order_photo_upload"));

describe("photo upload idempotency migration", () => {
  it("binds the key to the uploader and keeps one row per object", () => {
    assert.match(sql, /unique index if not exists service_order_photos_upload_key_uq\s+on public\.service_order_photos \(uploaded_by_user_id, upload_key\)\s+where upload_key is not null/);
    assert.match(sql, /unique index if not exists service_order_photos_object_key_uq\s+on public\.service_order_photos \(object_key\)/);
    assert.match(sql, /content_sha256 ~ '\^\[0-9a-f\]\{64\}\$'/);
  });

  it("decides under the order row lock, replaying before any other check", () => {
    const lock = body.indexOf("for update;");
    const replay = body.indexOf("'replayed'");
    const conflict = body.indexOf("'key_conflict'");
    const forbidden = body.indexOf("'forbidden'");
    const limit = body.indexOf("'limit_reached'");
    const insert = body.indexOf("insert into public.service_order_photos");
    assert.ok(lock > 0 && lock < replay && replay < conflict && conflict < forbidden && forbidden < limit && limit < insert);
    assert.match(body, /existing\.order_id = p_order_id and existing\.content_sha256 = p_content_sha256/);
  });

  it("uses the closure team rule and is callable only by the service role", () => {
    assert.match(body, /manager\.team_role = 'manager'\s+and manager\.manager_technician_id is null/);
    assert.match(body, /security invoker\s+set search_path = ''/);
    assert.match(sql, /revoke all on function public\.register_service_order_photo_upload\([^)]*\)\s+from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.register_service_order_photo_upload\([^)]*\)\s+to service_role;/);
  });
});
