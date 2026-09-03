import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const sql = readFileSync(
  new URL("../../supabase/migrations/20260903103000_customer_engagement_foundation.sql", import.meta.url),
  "utf8"
);

test("customer engagement tables use enforceable subjects and RLS", () => {
  for (const table of [
    "customer_interactions",
    "customer_follow_ups",
    "customer_feedback",
    "project_site_coordination",
  ]) {
    assert.match(sql, new RegExp(`create table public\\.${table}`, "i"));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`, "i"));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`, "i"));
  }
  assert.match(sql, /foreign key \(project_id, project_site_id\)[\s\S]*references public\.project_sites\(project_id, id\)/i);
  assert.match(sql, /customer_interactions_subject_exactly_one/i);
  assert.match(sql, /customer_follow_ups_subject_exactly_one/i);
});

test("project-site subjects are restricted to project schools", () => {
  assert.match(
    sql,
    /alter table public\.project_sites\s+add constraint project_sites_project_id_id_site_type_unique\s+unique \(project_id, id, site_type\)/i
  );

  for (const table of [
    "customer_interactions",
    "customer_follow_ups",
    "customer_feedback",
    "project_site_coordination",
  ]) {
    const tableDefinition = sql.match(
      new RegExp(`create table public\\.${table} \\(([\\s\\S]*?)\\n\\);`, "i")
    )?.[1];

    assert.ok(tableDefinition, `missing ${table} definition`);
    assert.match(
      tableDefinition,
      /project_site_type text not null default 'school' check \(project_site_type = 'school'\)/i
    );
    assert.match(
      tableDefinition,
      /foreign key \(project_id, project_site_id, project_site_type\)[\s\S]*references public\.project_sites\(project_id, id, site_type\)/i
    );
  }
});

test("interaction history is append-only and idempotency-aware", () => {
  assert.match(sql, /request_fingerprint text not null/i);
  assert.match(sql, /unique[\s\S]*actor_user_id[\s\S]*idempotency_key/i);
  assert.doesNotMatch(sql, /grant[^;]*(?:update|delete)[^;]*customer_interactions/i);
  assert.doesNotMatch(sql, /grant[^;]*(?:update|delete)[^;]*customer_feedback/i);
});

test("open follow-up access paths are bounded and indexed", () => {
  assert.match(sql, /customer_follow_ups_assignee_open_due_idx[\s\S]*assigned_user_id[\s\S]*due_at[\s\S]*id/i);
  assert.match(sql, /where status = 'open'/i);
  assert.match(sql, /customer_interactions_subject_history/i);
});
