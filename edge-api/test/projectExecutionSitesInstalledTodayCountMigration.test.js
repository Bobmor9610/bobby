import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260916130000_project_execution_sites_installed_today_count.sql', import.meta.url);

describe('project execution sites installed-today count migration', () => {
  it('counts sites installed today independently of stage/date filters', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /count\(\*\) filter \(where installed_at is not null and installed_at::date = current_date\) as installed_today/);
    assert.match(sql, /from base_sites/);
  });

  it('surfaces installedToday in the returned jsonb', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    assert.match(sql, /'installedToday', stage_counts\.installed_today/);
  });

  it('preserves the existing function signature (body-only replace)', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.read_project_execution_sites\(\s*p_project_id bigint,\s*p_site_id bigint default null,\s*p_area_id bigint default null,\s*p_team_ids bigint\[\] default null,\s*p_stage text default '',\s*p_query text default '',\s*p_city_code text default '',\s*p_limit integer default 50,\s*p_offset bigint default 0\s*\)/);
  });

  it('is a body-only replace preserving security invoker and search_path', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /security invoker/);
    assert.match(sql, /set search_path = ''/);
  });

  it('keeps grants restricted to service_role only', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /revoke all on function public\.read_project_execution_sites\(bigint, bigint, bigint, bigint\[\], text, text, text, integer, bigint\)\s*from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.read_project_execution_sites\(bigint, bigint, bigint, bigint\[\], text, text, text, integer, bigint\)\s*to service_role;/);
  });
});
