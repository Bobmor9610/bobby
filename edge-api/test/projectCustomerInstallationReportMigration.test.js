import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260915090000_project_customer_installation_report.sql', import.meta.url);

describe('project customer installation report migration', () => {
  it('gates on active project_customer_access and can_view_evidence', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /function public\.read_project_customer_installation_report/);
    assert.match(sql, /raise exception 'project_customer_access_required' using errcode = '42501'/);
    assert.match(sql, /v_can_view_evidence := coalesce\(v_can_view_evidence, false\)/);
    assert.match(sql, /case when v_can_view_evidence then coalesce\(\(/);
  });

  it('reports equipment installed counts and dates per type, not summed', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /'installedunitcount', eq\.installed_unit_count/);
    assert.match(sql, /'installedat', eq\.installed_at/);
    assert.match(sql, /join public\.project_equipment_types type/);
  });

  it('splits evidence into serial-number, installation, and old-unit arrays', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /'serialnumberevidence'/);
    assert.match(sql, /'installationevidence'/);
    assert.match(sql, /'oldunitevidence'/);
    assert.match(sql, /ev\.evidence_category = 'serial_number'/);
    assert.match(sql, /ev\.evidence_category = 'installation'/);
    assert.match(sql, /ev\.evidence_category = 'old_unit'/);
  });

  it('is security invoker with an empty search_path, and grants only service_role', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /security invoker/);
    assert.match(sql, /set search_path = ''/);
    assert.match(sql, /revoke all on function public\.read_project_customer_installation_report\(bigint, bigint\) from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.read_project_customer_installation_report\(bigint, bigint\) to service_role/);
  });
});
