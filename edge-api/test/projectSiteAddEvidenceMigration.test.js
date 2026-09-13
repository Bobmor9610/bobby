import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913150000_project_site_add_evidence.sql', import.meta.url);

describe('project site add evidence migration', () => {
  it('allows the new evidence_added event type', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /check \(event_type in \([\s\S]*'evidence_added'[\s\S]*\)\)/);
  });

  it('defines add_project_site_evidence as a role-gated, idempotent, audited RPC', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /function public\.add_project_site_evidence/);
    assert.match(sql, /'admin', 'operations_manager', 'technician'/);
    assert.match(sql, /project_action_role_denied/);
    assert.match(sql, /project_action_assignment_required/);
    assert.match(sql, /project_site_execution_not_found/);
    assert.match(sql, /project_idempotency_key_reused/);
    assert.match(sql, /insert into public\.audit_logs/);
    assert.match(sql, /'project_site_evidence_added'/);
    assert.match(sql, /insert into public\.project_command_receipts/);
    assert.match(sql, /revoke all on function public\.add_project_site_evidence[\s\S]*from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.add_project_site_evidence[\s\S]*to service_role/);
  });

  it('requires a valid evidence category on every item and caps the batch', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /jsonb_array_length\(v_evidence\) > 20/);
    assert.match(sql, /coalesce\(item->>'evidencecategory', ''\) not in \(\s*'serial_number', 'installation', 'old_unit'\s*\)/);
    assert.match(sql, /> 83886080/);
  });

  it('attaches evidence without changing the site stage or version', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /'evidence_added', v_execution\.stage, v_execution\.stage/);
  });
});
