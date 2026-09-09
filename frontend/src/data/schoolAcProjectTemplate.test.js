import {
  SCHOOL_AC_PROJECT_AREAS,
  buildSchoolAcProjectDraft,
  summarizeProjectAreas,
} from './schoolAcProjectTemplate';

describe('school AC project template', () => {
  it('preserves the source image quantities and school allocations', () => {
    expect(SCHOOL_AC_PROJECT_AREAS).toHaveLength(10);
    expect(summarizeProjectAreas(SCHOOL_AC_PROJECT_AREAS)).toEqual({
      areaCount: 10,
      targetCount: 20,
      unitCount: 6899,
      siteAllocationCount: 1426,
    });
    expect(SCHOOL_AC_PROJECT_AREAS.find((area) => area.code === 'EST')).toEqual({
      code: 'EST',
      name: 'المنطقة الشرقية',
      targets: [
        { equipmentTypeCode: 'window', equipmentTypeName: 'شباك', unitCount: 0, siteAllocationCount: 0 },
        { equipmentTypeCode: 'split', equipmentTypeName: 'إسبليت', unitCount: 0, siteAllocationCount: 0 },
      ],
    });
  });

  it('creates independent editable drafts', () => {
    const first = buildSchoolAcProjectDraft();
    const second = buildSchoolAcProjectDraft();
    first.areas[0].allocatedTeamCount = 4;
    expect(second.areas[0].allocatedTeamCount).toBe(0);
  });
});
