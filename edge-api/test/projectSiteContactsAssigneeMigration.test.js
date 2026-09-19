import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

const sql = fs.readFileSync(new URL('../../supabase/migrations/20260919231838_restore_project_site_contacts_with_assignee_filter.sql', import.meta.url), 'utf8');

test('execution-site read keeps assignee filtering and restores contacts and coordinates', () => {
  assert.match(sql, /p_assigned_user_id bigint default null/i);
  assert.match(sql, /execution\.assigned_user_id = p_assigned_user_id/i);
  for (const field of ['latitude', 'longitude', 'contact_phone', 'engineer_phone', 'supervisor_phone', 'guard_phone']) {
    assert.match(sql, new RegExp(`'${field}', paged\\.${field}`, 'i'));
  }
  assert.match(sql, /revoke all on function public\.read_project_execution_sites\(bigint, bigint, bigint, bigint\[\], text, text, text, integer, bigint, bigint\)/i);
  assert.match(sql, /grant execute on function public\.read_project_execution_sites[\s\S]+to service_role/i);
});
