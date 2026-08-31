const finiteNonNegative = (value) => {
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : 0;
};

const percentage = (completed, baseline) => {
  const total = finiteNonNegative(baseline);
  if (!total) return 0;
  return Math.round(Math.min(1, finiteNonNegative(completed) / total) * 1000) / 10;
};

export function calculateProjectProgress({
  baselineSchools,
  closedSchools,
  baselineUnits,
  acceptedUnits,
} = {}) {
  return {
    schoolPercentage: percentage(closedSchools, baselineSchools),
    equipmentPercentage: percentage(acceptedUnits, baselineUnits),
  };
}

export function customerSafeProjectSummary(report = {}) {
  const project = report.project || {};
  const schools = report.schools || {};
  const equipment = report.equipment || {};
  const progress = calculateProjectProgress({
    baselineSchools: schools.baseline,
    closedSchools: schools.closed,
    baselineUnits: equipment.baseline,
    acceptedUnits: equipment.accepted,
  });

  return {
    project: {
      id: project.id,
      code: project.code || project.project_code || '',
      name: project.name || '',
    },
    schools: {
      baseline: finiteNonNegative(schools.baseline),
      closed: finiteNonNegative(schools.closed),
    },
    equipment: {
      baseline: finiteNonNegative(equipment.baseline),
      accepted: finiteNonNegative(equipment.accepted),
    },
    ...progress,
  };
}

export function customerFileProjectSummary(project = {}) {
  return {
    id: project.id,
    projectCode: String(project.projectCode || project.project_code || project.code || ''),
    name: String(project.name || ''),
    schoolPercentage: Math.min(100, finiteNonNegative(project.schoolPercentage)),
    equipmentPercentage: Math.min(100, finiteNonNegative(project.equipmentPercentage)),
  };
}
