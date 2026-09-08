import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';

const migrationUrl = new URL('../../supabase/migrations/20260908120000_normalize_ras_tanura_city_aliases.sql', import.meta.url);

describe('technician coverage city aliases migration', () => {
  it('adds the provider spelling without rewriting already-normalized catalogs', async () => {
    const sql = await readFile(migrationUrl, 'utf8');
    assert.match(sql, /update public\.operational_cities/i);
    assert.match(sql, /Ras Tanurah/);
    assert.match(sql, /where code = 'ras_tanura'/i);
    assert.match(sql, /not aliases @>/i);
  });
});
