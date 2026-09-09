import {
  buildSchoolAcProjectDraft,
  summarizeProjectAreas,
} from './schoolAcProjectTemplate';

describe('school AC project template', () => {
  const referenceData = {
    regions: [
      { code: 'riyadh', nameAr: 'منطقة الرياض', nameEn: 'Riyadh Region', sortOrder: 10 },
      { code: 'makkah', nameAr: 'منطقة مكة المكرمة', nameEn: 'Makkah Region', sortOrder: 20 },
      { code: 'madinah', nameAr: 'منطقة المدينة المنورة', nameEn: 'Madinah Region', sortOrder: 30 },
      { code: 'eastern', nameAr: 'المنطقة الشرقية', nameEn: 'Eastern Region', sortOrder: 40 },
      { code: 'qassim', nameAr: 'منطقة القصيم', nameEn: 'Qassim Region', sortOrder: 50 },
      { code: 'asir', nameAr: 'منطقة عسير', nameEn: 'Asir Region', sortOrder: 60 },
      { code: 'tabuk', nameAr: 'منطقة تبوك', nameEn: 'Tabuk Region', sortOrder: 70 },
      { code: 'hail', nameAr: 'منطقة حائل', nameEn: 'Hail Region', sortOrder: 80 },
      { code: 'northern_borders', nameAr: 'منطقة الحدود الشمالية', nameEn: 'Northern Borders Region', sortOrder: 90 },
      { code: 'jazan', nameAr: 'منطقة جازان', nameEn: 'Jazan Region', sortOrder: 100 },
      { code: 'najran', nameAr: 'منطقة نجران', nameEn: 'Najran Region', sortOrder: 110 },
      { code: 'baha', nameAr: 'منطقة الباحة', nameEn: 'Al Bahah Region', sortOrder: 120 },
      { code: 'jawf', nameAr: 'منطقة الجوف', nameEn: 'Al Jawf Region', sortOrder: 130 },
      { code: 'retired', nameAr: 'متوقفة', nameEn: 'Retired', sortOrder: 140, isActive: false },
    ],
  };

  it('defaults to all active canonical Saudi regions with source-neutral targets', () => {
    const draft = buildSchoolAcProjectDraft(referenceData);
    expect(draft.scopeType).toBe('national');
    expect(draft.countryCode).toBe('SA');
    expect(draft.scopeRegionCode).toBeNull();
    expect(draft.areas).toHaveLength(13);
    expect(draft.areas.map((area) => area.code)).toEqual([
      'RIYADH', 'MAKKAH', 'MADINAH', 'EASTERN', 'QASSIM', 'ASIR', 'TABUK',
      'HAIL', 'NORTHERN_BORDERS', 'JAZAN', 'NAJRAN', 'BAHA', 'JAWF',
    ]);
    expect(draft.areas.every((area) => area.regionCode === area.code.toLowerCase())).toBe(true);
    expect(summarizeProjectAreas(draft.areas)).toMatchObject({
      areaCount: 13,
      targetCount: 26,
      unitCount: 0,
      siteAllocationCount: 0,
    });
    expect(JSON.stringify(draft)).not.toContain('6899');
    expect(JSON.stringify(draft)).not.toContain('1426');
  });

  it('supports a regional project and a national subset', () => {
    const regional = buildSchoolAcProjectDraft(referenceData, {
      scopeType: 'regional',
      scopeRegionCode: 'eastern',
    });
    expect(regional.scopeRegionCode).toBe('eastern');
    expect(regional.areas.map((area) => area.regionCode)).toEqual(['eastern']);

    const subset = buildSchoolAcProjectDraft(referenceData, {
      scopeType: 'national',
      selectedRegionCodes: ['eastern', 'riyadh'],
    });
    expect(subset.scopeRegionCode).toBeNull();
    expect(subset.areas.map((area) => area.regionCode)).toEqual(['riyadh', 'eastern']);
  });

  it('creates independent editable drafts', () => {
    const first = buildSchoolAcProjectDraft(referenceData);
    const second = buildSchoolAcProjectDraft(referenceData);
    first.areas[0].allocatedTeamCount = 4;
    expect(second.areas[0].allocatedTeamCount).toBe(0);
  });
});
