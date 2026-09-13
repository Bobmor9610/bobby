import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913120000_project_execution_evidence_category.sql', import.meta.url);

describe('project execution evidence category migration', () => {
  it('adds a not-null evidence_category column with a default and a check constraint', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /alter table public\.project_execution_evidence/);
    assert.match(sql, /add column evidence_category text not null default 'installation'/);
    assert.match(sql, /check \(evidence_category in \('serial_number', 'installation', 'old_unit'\)\)/);
  });
});
