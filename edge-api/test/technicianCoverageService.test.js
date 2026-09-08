import assert from 'node:assert/strict';
import { describe, it } from 'node:test';

import {
  normalizeTechnicianCoverageAlias,
} from '../src/services/technicianCoverageService.js';

describe('technician coverage aliases', () => {
  for (const city of ['Ras Tanurah', 'ras tanura', 'راس تنورة', 'رأس تنوره']) {
    it(`maps ${city} to the canonical Ras Tanura coverage`, () => {
      assert.equal(normalizeTechnicianCoverageAlias(city), 'ras_tanura');
    });
  }
});
