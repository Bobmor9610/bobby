import { getTechnicianCoverageCityKeys } from './technicianCoverage';

describe('technician coverage city options', () => {
  it('expands regional coverage into stable city keys and keeps direct cities', () => {
    const cities = getTechnicianCoverageCityKeys(['east', 'riyadh', 'الرياض']);

    expect(cities).toContain('dammam');
    expect(cities).toContain('khobar');
    expect(cities.filter((city) => city === 'riyadh')).toHaveLength(1);
    expect(cities).not.toContain('east');
  });
});
