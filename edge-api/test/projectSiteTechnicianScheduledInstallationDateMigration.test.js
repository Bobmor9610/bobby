import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260916100000_project_site_technician_scheduled_installation_date.sql', import.meta.url);

describe('project site technician scheduled installation date migration', () => {
  it('adds a nullable scheduled_installation_date column', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /alter table public\.project_site_executions/);
    assert.match(sql, /add column scheduled_installation_date date;/);
  });

  it('adds the new param as an optional trailing default, preserving the existing signature order', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /p_actor jsonb,\s*p_scheduled_installation_date date default null/);
  });

  it('persists the scheduled date on assignment and returns it', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /scheduled_installation_date = p_scheduled_installation_date/);
    assert.match(sql, /'scheduledinstallationdate', v_execution\.scheduled_installation_date/);
  });

  it('keeps every existing role gate and error code unchanged', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /technician_manager_access_required/);
    assert.match(sql, /technician_outside_manager_team/);
    assert.match(sql, /project_team_lead_access_required/);
    assert.match(sql, /execution_already_started/);
    assert.match(sql, /execution_version_conflict/);
  });

  it('grants execute only to service_role on the new 8-arg signature', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /revoke all on function public\.assign_project_site_technician\(\s*bigint, bigint, integer, bigint, bigint, bigint, jsonb, date\s*\) from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.assign_project_site_technician\(\s*bigint, bigint, integer, bigint, bigint, bigint, jsonb, date\s*\) to service_role/);
  });
});
