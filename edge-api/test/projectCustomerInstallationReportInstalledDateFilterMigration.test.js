import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260916150000_project_customer_installation_report_installed_date_filter.sql', import.meta.url);

describe('project customer installation report installed-date filter migration', () => {
  it('adds two optional trailing date params without changing existing ones', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /p_customer_user_id bigint,\s*p_installed_from date default null,\s*p_installed_to date default null/);
  });

  it('rejects an inverted date range before touching the database', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /p_installed_from is not null and p_installed_to is not null and p_installed_from > p_installed_to/);
  });

  it('excludes schools without an installed date whenever a bound is supplied', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /\(p_installed_from is null and p_installed_to is null\)/);
    assert.match(sql, /execution\.installed_at is not null\s*\n\s*and \(p_installed_from is null or execution\.installed_at::date >= p_installed_from\)\s*\n\s*and \(p_installed_to is null or execution\.installed_at::date <= p_installed_to\)/);
  });

  it('is a body-only replace preserving security invoker and search_path', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.read_project_customer_installation_report\(/);
    assert.match(sql, /security invoker/);
    assert.match(sql, /set search_path = ''/);
  });

  it('locks the 4-param overload down to service_role only', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /revoke all on function public\.read_project_customer_installation_report\(bigint, bigint, date, date\)\s*from public, anon, authenticated;/);
    assert.match(sql, /grant execute on function public\.read_project_customer_installation_report\(bigint, bigint, date, date\)\s*to service_role;/);
  });
});
