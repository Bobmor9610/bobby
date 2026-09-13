import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913120500_project_execution_evidence_category_limits.sql', import.meta.url);

describe('project execution evidence category and limits migration', () => {
  it('raises the evidence batch and total-size limits', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /jsonb_array_length\(v_evidence\) > 20/);
    assert.match(sql, /> 83886080/);
  });

  it('requires a valid evidence_category on every item and persists it', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /coalesce\(item->>'evidencecategory', ''\) not in \(\s*'serial_number', 'installation', 'old_unit'\s*\)/);
    assert.match(sql, /insert into public\.project_execution_evidence \([\s\S]*evidence_category[\s\S]*\)/);
    assert.match(sql, /coalesce\(item->>'evidencecategory', 'installation'\)/);
  });

  it('is a body-only replace with the unchanged signature', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.execute_project_site_action\(/);
    assert.match(sql, /p_actor_role text,\s*p_actor jsonb/);
  });
});
