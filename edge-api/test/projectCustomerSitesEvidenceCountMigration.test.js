import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913090500_project_customer_sites_evidence_count.sql', import.meta.url);

describe('project customer sites evidence count migration', () => {
  it('adds a client-visible evidence count per site without changing the function signature', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.read_project_customer_sites\(/);
    assert.match(sql, /evd\.visibility = 'client'/);
    assert.match(sql, /'evidencecount'/);
  });
});
