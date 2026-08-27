import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260820074432_project_customer_access.sql', import.meta.url);

describe('project customer access migration', () => {
  it('links an active customer account to one project without broad project access', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create table public\.project_customer_access/);
    assert.match(sql, /unique \(project_id, user_id\)/);
    assert.match(sql, /status text not null default 'active'/);
    assert.match(sql, /can_view_evidence boolean not null default true/);
    assert.match(sql, /enable row level security/);
  });

  it('grants and revokes access through a service-role-only atomic RPC with audit', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /function public\.set_project_customer_access/);
    assert.match(sql, /'customer' = any/);
    assert.match(sql, /insert into public\.audit_logs/);
    assert.match(sql, /revoke all on function public\.set_project_customer_access[\s\S]*from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.set_project_customer_access[\s\S]*to service_role/);
  });
});
