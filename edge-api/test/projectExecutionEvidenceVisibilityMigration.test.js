import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913090000_project_execution_evidence_visibility.sql', import.meta.url);

describe('project execution evidence visibility migration', () => {
  it('grants service_role a narrow update on the visibility column only', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /grant update \(visibility\) on table public\.project_execution_evidence to service_role/);
  });

  it('changes visibility through an atomic RPC with an audit trail', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /function public\.set_project_execution_evidence_visibility/);
    assert.match(sql, /normalized_visibility not in \('internal', 'client'\)/);
    assert.match(sql, /raise exception 'evidence_not_found'/);
    assert.match(sql, /insert into public\.audit_logs/);
    assert.match(sql, /'project_execution_evidence_visibility_changed'/);
    assert.match(sql, /revoke all on function public\.set_project_execution_evidence_visibility[\s\S]*from public, anon, authenticated/);
    assert.match(sql, /grant execute on function public\.set_project_execution_evidence_visibility[\s\S]*to service_role/);
  });
});
