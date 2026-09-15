import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260916140000_project_customer_sites_installed_today_count.sql', import.meta.url);

describe('project customer sites installed-today count migration', () => {
  it('counts today-installed sites independently of active search/stage/date filters', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /today_count as \(/);
    assert.match(sql, /execution\.installed_at is not null\s*\n\s*and execution\.installed_at::date = current_date/);
    const todayCountBlock = sql.slice(sql.indexOf('today_count as ('), sql.indexOf('paged_sites as ('));
    assert.doesNotMatch(todayCountBlock, /v_query/);
    assert.doesNotMatch(todayCountBlock, /v_stage/);
    assert.doesNotMatch(todayCountBlock, /p_installed_from/);
    assert.doesNotMatch(todayCountBlock, /p_installed_to/);
  });

  it('surfaces installedToday in the returned jsonb', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    assert.match(sql, /'installedToday', today_count\.installed_today/);
  });

  it('preserves the existing function signature (body-only replace)', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.read_project_customer_sites\(\s*p_project_id bigint,\s*p_customer_user_id bigint,\s*p_query text default '',\s*p_stage text default '',\s*p_limit integer default 20,\s*p_offset bigint default 0,\s*p_installed_from date default null,\s*p_installed_to date default null\s*\)/);
  });

  it('is a body-only replace preserving security invoker and search_path', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /security invoker/);
    assert.match(sql, /set search_path = ''/);
  });

  it('locks the 8-param overload down to service_role only', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /revoke all on function public\.read_project_customer_sites\(bigint, bigint, text, text, integer, bigint, date, date\)\s*from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.read_project_customer_sites\(bigint, bigint, text, text, integer, bigint, date, date\)\s*to service_role;/);
  });
});
