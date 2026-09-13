import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260913090501_project_customer_sites_evidence_count_visibility_gate.sql', import.meta.url);

describe('project customer sites evidence count visibility gate migration', () => {
  it('gates the evidence count behind can_view_evidence without changing the function signature', async () => {
    const sql = (await readFile(migrationUrl, 'utf8')).toLowerCase();
    assert.match(sql, /create or replace function public\.read_project_customer_sites\(/);
    assert.match(sql, /select access\.can_view_evidence\s+into v_can_view_evidence/);
    assert.match(sql, /case when v_can_view_evidence then coalesce\(evidence_counts\.evidence_count, 0\) else 0 end as evidence_count/);
    assert.match(sql, /evd\.visibility = 'client'/);
    assert.match(sql, /'evidencecount'/);
  });
});
