const EQUIPMENT_PLACEHOLDERS = Object.freeze([
  Object.freeze({ equipmentTypeCode: 'window', equipmentTypeName: 'شباك', unitCount: 0, siteAllocationCount: 0 }),
  Object.freeze({ equipmentTypeCode: 'split', equipmentTypeName: 'إسبليت', unitCount: 0, siteAllocationCount: 0 }),
]);

function normalizedRegions(referenceData = {}) {
  const source = Array.isArray(referenceData?.regions)
    ? referenceData.regions
    : Array.isArray(referenceData?.operationalRegions) ? referenceData.operationalRegions : [];
  return source
    .filter((region) => region && region.isActive !== false && region.is_active !== false)
    .map((region) => ({
      code: String(region.code || '').trim().toLowerCase(),
      name: String(region.nameAr || region.name_ar || region.nameEn || region.name_en || region.code || '').trim(),
      sortOrder: Number(region.sortOrder ?? region.sort_order ?? 0),
    }))
    .filter((region) => /^[a-z0-9][a-z0-9_:-]{0,63}$/.test(region.code) && region.name)
    .sort((left, right) => left.sortOrder - right.sortOrder || left.code.localeCompare(right.code));
}

function areaCode(regionCode) {
  return regionCode.replace(/[^a-z0-9]+/gi, '_').replace(/^_+|_+$/g, '').toUpperCase();
}

function targetPlaceholders() {
  return EQUIPMENT_PLACEHOLDERS.map((target) => ({ ...target }));
}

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

export function buildSchoolAcProjectDraft(
  referenceData = {},
  { scopeType = 'national', scopeRegionCode = '', selectedRegionCodes } = {},
) {
  const regions = normalizedRegions(referenceData);
  const normalizedScopeType = scopeType === 'regional' ? 'regional' : 'national';
  const selected = new Set((Array.isArray(selectedRegionCodes) ? selectedRegionCodes : regions.map((region) => region.code))
    .map((code) => String(code || '').trim().toLowerCase()));
  const regionalCode = String(scopeRegionCode || '').trim().toLowerCase() || regions.find((region) => selected.has(region.code))?.code || '';
  const chosenRegions = regions.filter((region) => normalizedScopeType === 'regional'
    ? region.code === regionalCode
    : selected.has(region.code));

  return {
    projectCode: 'SCHOOL-AC-2026',
    name: 'مشروع توريد وتركيب مكيفات المدارس',
    description: 'خطة نقل وتسليم وتركيب مكيفات الشباك والإسبليت في المدارس المستهدفة.',
    status: 'draft',
    transportMethodology: '',
    installationStartDate: '',
    targetCompletionDate: '',
    scopeType: normalizedScopeType,
    countryCode: 'SA',
    scopeRegionCode: normalizedScopeType === 'regional' ? (regionalCode || null) : null,
    areas: chosenRegions.map((region) => ({
      code: areaCode(region.code),
      name: region.name,
      regionCode: region.code,
      plannedStartDate: '',
      targetCompletionDate: '',
      allocatedTeamCount: 0,
      parallelGroupCode: '',
      targets: targetPlaceholders(),
    })),
  };
}

export const schoolAcProjectTemplateInternals = Object.freeze({ normalizedRegions, areaCode });
