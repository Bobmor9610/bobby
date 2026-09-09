const target = (equipmentTypeCode, equipmentTypeName, unitCount, siteAllocationCount) => ({
  equipmentTypeCode,
  equipmentTypeName,
  unitCount,
  siteAllocationCount,
});

export const SCHOOL_AC_PROJECT_AREAS = Object.freeze([
  { code: 'JED', name: 'جدة', window: [800, 95], split: [1200, 195] },
  { code: 'TAI', name: 'الطائف', window: [150, 48], split: [700, 120] },
  { code: 'MED', name: 'المدينة', window: [788, 287], split: [1034, 167] },
  { code: 'YNB', name: 'ينبع', window: [101, 53], split: [149, 45] },
  { code: 'MHD', name: 'المهد', window: [114, 62], split: [17, 5] },
  { code: 'ULA', name: 'العلا', window: [10, 6], split: [26, 6] },
  { code: 'MAK', name: 'مكة', window: [360, 62], split: [550, 99] },
  { code: 'QNF', name: 'القنفذة', window: [35, 4], split: [534, 103] },
  { code: 'LTH', name: 'الليث', window: [55, 9], split: [276, 60] },
  { code: 'EST', name: 'المنطقة الشرقية', window: [0, 0], split: [0, 0] },
].map((area) => Object.freeze({
  code: area.code,
  name: area.name,
  targets: Object.freeze([
    Object.freeze(target('window', 'شباك', area.window[0], area.window[1])),
    Object.freeze(target('split', 'إسبليت', area.split[0], area.split[1])),
  ]),
})));

export function summarizeProjectAreas(areas = []) {
  return areas.reduce((summary, area) => {
    summary.areaCount += 1;
    for (const item of area.targets || []) {
      summary.targetCount += 1;
      summary.unitCount += Number(item.unitCount || 0);
      summary.siteAllocationCount += Number(item.siteAllocationCount || 0);
    }
    return summary;
  }, { areaCount: 0, targetCount: 0, unitCount: 0, siteAllocationCount: 0 });
}

export function buildSchoolAcProjectDraft() {
  return {
    projectCode: 'SCHOOL-AC-2026',
    name: 'مشروع توريد وتركيب مكيفات المدارس',
    description: 'خطة نقل وتسليم وتركيب مكيفات الشباك والإسبليت في المدارس المستهدفة.',
    status: 'draft',
    transportMethodology: '',
    installationStartDate: '',
    targetCompletionDate: '',
    areas: SCHOOL_AC_PROJECT_AREAS.map((area) => ({
      code: area.code,
      name: area.name,
      plannedStartDate: '',
      targetCompletionDate: '',
      allocatedTeamCount: 0,
      parallelGroupCode: '',
      targets: area.targets.map((item) => ({ ...item })),
    })),
  };
}
