import {
  doesTechnicianCoverCity,
  getTechnicianCoverageCityKeys,
  normalizeTechnicianCoverageKey,
  toggleTechnicianCoverageSelection,
} from './technicianCoverage';

describe('technician coverage city options', () => {
  it('expands regional coverage into stable city keys and keeps direct cities', () => {
    const cities = getTechnicianCoverageCityKeys(['east', 'riyadh', 'الرياض']);

    expect(cities).toContain('dammam');
    expect(cities).toContain('khobar');
    expect(cities.filter((city) => city === 'riyadh')).toHaveLength(1);
    expect(cities).not.toContain('east');
  });
});

describe('coverage selection behavior', () => {
  it('keeps a precise non-overlapping scope when switching between a region and its cities', () => {
    expect(toggleTechnicianCoverageSelection(['dammam', 'ras_tanura'], 'east')).toEqual(['east']);
    expect(toggleTechnicianCoverageSelection(['east'], 'ras_tanura')).toEqual(['ras_tanura']);
  });
});

describe('technician coverage aliases', () => {
  it.each(['Ras Tanurah', 'ras tanura', 'راس تنورة', 'رأس تنوره'])(
    'normalizes the Ras Tanura source variant %s to the saved coverage key',
    (city) => {
      expect(normalizeTechnicianCoverageKey(city)).toBe('ras_tanura');
      expect(doesTechnicianCoverCity(['ras_tanura'], city)).toBe(true);
      expect(doesTechnicianCoverCity(['east'], city)).toBe(true);
    }
  );
});
