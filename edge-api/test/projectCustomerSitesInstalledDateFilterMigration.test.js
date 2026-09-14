import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260916090000_project_customer_sites_installed_date_filter.sql', import.meta.url);

describe('project customer sites installed-date filter migration', () => {
  it('adds two optional trailing date params without changing existing ones', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /p_offset bigint default 0,\s*p_installed_from date default null,\s*p_installed_to date default null/);
  });

  it('rejects an inverted date range before touching the database', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /p_installed_from is not null and p_installed_to is not null and p_installed_from > p_installed_to/);
  });

  it('filters base_sites by installed_at date range, narrowing stage counts too', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /and \(p_installed_from is null or \(execution\.installed_at is not null and execution\.installed_at::date >= p_installed_from\)\)/);
    assert.match(sql, /and \(p_installed_to is null or \(execution\.installed_at is not null and execution\.installed_at::date <= p_installed_to\)\)/);
  });

  it('is a body-only replace preserving security invoker and search_path', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.read_project_customer_sites\(/);
    assert.match(sql, /security invoker/);
    assert.match(sql, /set search_path = ''/);
  });
});
