import { equipmentLines } from './projectExecution';

describe('equipmentLines', () => {
  it('carries each line\'s installed_at through as installedAt', () => {
    const lines = equipmentLines({
      project_site_equipment_targets: [{ equipment_type_id: 7, baseline_unit_count: 4 }],
      equipment: [{ equipment_type_id: 7, delivered_unit_count: 4, installed_unit_count: 4, accepted_unit_count: 0, installed_at: '2026-09-10T08:00:00Z' }],
    });
    expect(lines[0].installedAt).toBe('2026-09-10T08:00:00Z');
  });
});
