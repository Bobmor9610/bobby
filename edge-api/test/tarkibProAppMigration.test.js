import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const migration = readFileSync(
  new URL("../../supabase/migrations/20260810014635_tarkib_pro_app_control.sql", import.meta.url),
  "utf8"
);

describe("Tarkib Pro app control migration", () => {
  it("uses isolated tables with RLS and no browser-role grants", () => {
    for (const table of ["tarkib_pro_app_control", "tarkib_pro_app_devices", "tarkib_pro_app_events"]) {
      assert.match(migration, new RegExp(`create table if not exists public\\.${table}`));
      assert.match(migration, new RegExp(`alter table public\\.${table} enable row level security`));
      assert.match(migration, new RegExp(`revoke all on table public\\.${table} from anon, authenticated`));
    }
    assert.doesNotMatch(migration, /kumeeltech_app_control\s+alter/i);
  });
});
