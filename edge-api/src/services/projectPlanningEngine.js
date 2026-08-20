const DAY_MS = 24 * 60 * 60 * 1000;
const OPPORTUNITY_RATES = Object.freeze({ window: 8, split: 5 });
const REASON_ORDER = Object.freeze([
  "missing_source",
  "source_variance",
  "missing_productivity",
  "team_shortage",
  "deadline_miss",
  "deadline_buffer_thin",
  "manual_parallel_constraint",
]);

export function calculateAreaLoad(area = {}, profile = {}, opportunity = false) {
  const windowRate = opportunity ? OPPORTUNITY_RATES.window : Number(profile.windowUnitsPerTeamDay || 0);
  const splitRate = opportunity ? OPPORTUNITY_RATES.split : Number(profile.splitUnitsPerTeamDay || 0);
  const windowTeamDays = windowRate > 0 ? round2(Number(area.windowUnits || 0) / windowRate) : 0;
  const splitTeamDays = splitRate > 0 ? round2(Number(area.splitUnits || 0) / splitRate) : 0;
  const rawTeamDays = round2(windowTeamDays + splitTeamDays);
  const riskBuffer = Math.max(0, Number(profile.riskBufferPercent || 0)) / 100;
  return {
    windowTeamDays,
    splitTeamDays,
    rawTeamDays,
    bufferedTeamDays: Math.ceil(rawTeamDays * (1 + riskBuffer)),
  };
}

export function isWorkingDate(isoDate, profile = {}) {
  const date = parseIsoDate(isoDate);
  if (!date) return false;
  const isoWeekday = date.getUTCDay() === 0 ? 7 : date.getUTCDay();
  const weekdays = normalizeWeekdays(profile.workingIsoWeekdays);
  const excluded = new Set(Array.isArray(profile.nonWorkingDates) ? profile.nonWorkingDates : []);
  return weekdays.includes(isoWeekday) && !excluded.has(isoDate);
}

export function addWorkingDays(isoDate, amount, profile = {}) {
  let current = parseIsoDate(isoDate);
  if (!current) throw new TypeError("A valid ISO start date is required");
  while (!isWorkingDate(formatIsoDate(current), profile)) current = addCalendarDays(current, 1);
  const count = Math.max(0, Math.trunc(Number(amount) || 0));
  let advanced = 0;
  while (advanced < count) {
    current = addCalendarDays(current, 1);
    if (isWorkingDate(formatIsoDate(current), profile)) advanced += 1;
  }
  return formatIsoDate(current);
}

export function classifyRisk({
  blockedReasons = [],
  expectedCompletionDate,
  requiredCompletionDate,
  slackWorkingDays = 0,
  mobilizationWorkingDays = 0,
} = {}) {
  if (blockedReasons.length) {
    return { riskLevel: "blocked", reasonCodes: sortReasons(blockedReasons) };
  }
  if (expectedCompletionDate > requiredCompletionDate) {
    return { riskLevel: "red", reasonCodes: ["deadline_miss"] };
  }
  if (slackWorkingDays <= mobilizationWorkingDays) {
    return { riskLevel: "amber", reasonCodes: ["deadline_buffer_thin"] };
  }
  return { riskLevel: "green", reasonCodes: [] };
}

export function buildProjectPlan(input = {}) {
  const profile = input.profile || {};
  const areas = Array.isArray(input.areas) ? input.areas : [];
  const readinessReasons = planningReadinessReasons({ ...input, profile, areas });
  if (readinessReasons.length) {
    return blockedPlan(input, profile, readinessReasons);
  }

  const officialAreas = orderAreas(areas).map((source) => ({
    source,
    load: calculateAreaLoad(source, profile, false),
  }));
  const opportunityAreas = orderAreas(areas).map((source) => ({
    source,
    load: calculateAreaLoad(source, profile, true),
  }));
  const officialSchedule = scheduleAreas(officialAreas, profile);
  const opportunitySchedule = scheduleAreas(opportunityAreas, profile);
  const expectedCompletionDate = officialSchedule.completionDate;
  const opportunityCompletionDate = opportunitySchedule.completionDate;
  const requiredCompletionDate = profile.requiredCompletionDate;
  const slackWorkingDays = countWorkingSlack(expectedCompletionDate, requiredCompletionDate, profile);
  const risk = classifyRisk({
    expectedCompletionDate,
    requiredCompletionDate,
    slackWorkingDays,
    mobilizationWorkingDays: Number(profile.mobilizationWorkingDays || 0),
  });
  const horizonDays = countWorkingDaysInclusive(
    officialSchedule.startDate,
    requiredCompletionDate,
    profile,
  );
  const totalTeamDays = officialAreas.reduce((sum, entry) => sum + entry.load.bufferedTeamDays, 0);
  const globalReasons = [...risk.reasonCodes];
  if (totalTeamDays > Number(profile.availableTeamCount) * Math.max(1, horizonDays)) {
    globalReasons.push("team_shortage");
  }
  const sourceHasVariance = areas.some((item) => String(item.readiness || "ready") === "variance");
  if (sourceHasVariance) globalReasons.push("source_variance");

  const areaItems = officialSchedule.items.map((scheduled) => {
    const areaDeadline = validIsoDate(scheduled.source.targetCompletionDate)
      ? scheduled.source.targetCompletionDate
      : requiredCompletionDate;
    const areaSlack = countWorkingSlack(scheduled.completionDate, areaDeadline, profile);
    const areaRisk = classifyRisk({
      expectedCompletionDate: scheduled.completionDate,
      requiredCompletionDate: areaDeadline,
      slackWorkingDays: areaSlack,
      mobilizationWorkingDays: Number(profile.mobilizationWorkingDays || 0),
    });
    const itemReasons = [...areaRisk.reasonCodes];
    if (String(scheduled.source.parallelGroupCode || "").trim()) {
      itemReasons.push("manual_parallel_constraint");
    }
    return {
      projectAreaId: Number(scheduled.source.id),
      areaCode: String(scheduled.source.code || ""),
      schoolCount: Math.max(0, Number(scheduled.source.schoolCount || 0)),
      windowUnits: Math.max(0, Number(scheduled.source.windowUnits || 0)),
      splitUnits: Math.max(0, Number(scheduled.source.splitUnits || 0)),
      windowTeamDays: scheduled.load.windowTeamDays,
      splitTeamDays: scheduled.load.splitTeamDays,
      bufferedTeamDays: scheduled.load.bufferedTeamDays,
      recommendedTeamCount: scheduled.teamCount,
      parallelWave: scheduled.wave,
      proposedStartDate: scheduled.startDate,
      proposedCompletionDate: scheduled.completionDate,
      slackWorkingDays: areaSlack,
      riskLevel: areaRisk.riskLevel,
      reasonCodes: sortReasons(itemReasons),
    };
  });

  const reasonCodes = sortReasons(globalReasons);
  const riskLevel = risk.riskLevel === "green" && reasonCodes.includes("source_variance")
    ? "amber"
    : risk.riskLevel;
  return {
    summary: {
      sourceRevision: Number(input.sourceRevision),
      sourceImportId: String(input.sourceImportId),
      profileVersion: Math.max(0, Number(profile.version || 0)),
      planStartDate: profile.planStartDate,
      expectedCompletionDate,
      opportunityCompletionDate,
      requiredCompletionDate,
      riskLevel,
      reasonCodes,
      totalTeamDays,
      slackWorkingDays,
      assumptions: {
        committedRates: {
          window: Number(profile.windowUnitsPerTeamDay),
          split: Number(profile.splitUnitsPerTeamDay),
        },
        opportunityRates: { ...OPPORTUNITY_RATES },
        availableTeamCount: Number(profile.availableTeamCount),
        mobilizationWorkingDays: Number(profile.mobilizationWorkingDays || 0),
        riskBufferPercent: Number(profile.riskBufferPercent || 0),
        workingIsoWeekdays: normalizeWeekdays(profile.workingIsoWeekdays),
        nonWorkingDates: [...(profile.nonWorkingDates || [])].sort(),
      },
    },
    areaItems,
    waves: officialSchedule.waves,
  };
}

function planningReadinessReasons({ profile, sourceRevision, sourceImportId, areas }) {
  const reasons = [];
  if (Number(sourceRevision || 0) <= 0 || !String(sourceImportId || "").trim() || !areas.length) {
    reasons.push("missing_source");
  }
  if (
    Number(profile.windowUnitsPerTeamDay || 0) <= 0
    || Number(profile.splitUnitsPerTeamDay || 0) <= 0
    || Number(profile.availableTeamCount || 0) <= 0
    || !validIsoDate(profile.planStartDate)
    || !validIsoDate(profile.requiredCompletionDate)
  ) {
    reasons.push("missing_productivity");
  }
  return sortReasons(reasons);
}

function blockedPlan(input, profile, reasons) {
  return {
    summary: {
      sourceRevision: Math.max(0, Number(input.sourceRevision || 0)),
      sourceImportId: String(input.sourceImportId || ""),
      profileVersion: Math.max(0, Number(profile.version || 0)),
      planStartDate: profile.planStartDate || null,
      expectedCompletionDate: null,
      opportunityCompletionDate: null,
      requiredCompletionDate: profile.requiredCompletionDate || null,
      riskLevel: "blocked",
      reasonCodes: reasons,
      totalTeamDays: 0,
      slackWorkingDays: null,
      assumptions: {
        committedRates: {
          window: Number(profile.windowUnitsPerTeamDay || 0),
          split: Number(profile.splitUnitsPerTeamDay || 0),
        },
        opportunityRates: { ...OPPORTUNITY_RATES },
      },
    },
    areaItems: [],
    waves: [],
  };
}

function scheduleAreas(entries, profile) {
  const mobilization = Math.max(0, Math.trunc(Number(profile.mobilizationWorkingDays || 0)));
  const startDate = addWorkingDays(profile.planStartDate, mobilization, profile);
  const horizonDays = Math.max(1, countWorkingDaysInclusive(startDate, profile.requiredCompletionDate, profile));
  const availableTeams = Math.max(1, Math.trunc(Number(profile.availableTeamCount)));
  const scheduled = [];
  const waves = [];
  let waveNumber = 1;
  let waveStartDate = startDate;
  let waveItems = [];
  let waveTeamCount = 0;

  const closeWave = () => {
    if (!waveItems.length) return;
    const completionDate = waveItems.reduce(
      (latest, item) => item.completionDate > latest ? item.completionDate : latest,
      waveItems[0].completionDate,
    );
    waves.push({
      wave: waveNumber,
      startDate: waveStartDate,
      completionDate,
      teamCount: waveTeamCount,
      projectAreaIds: waveItems.map((item) => Number(item.source.id)),
    });
    waveNumber += 1;
    waveStartDate = addWorkingDays(completionDate, 1, profile);
    waveItems = [];
    waveTeamCount = 0;
  };

  for (const entry of entries) {
    const teamCount = Math.min(
      availableTeams,
      Math.max(1, Math.ceil(entry.load.bufferedTeamDays / horizonDays)),
    );
    if (waveItems.length && waveTeamCount + teamCount > availableTeams) closeWave();
    const durationDays = Math.max(1, Math.ceil(entry.load.bufferedTeamDays / teamCount));
    const completionDate = addWorkingDays(waveStartDate, durationDays - 1, profile);
    const item = {
      ...entry,
      teamCount,
      wave: waveNumber,
      startDate: waveStartDate,
      completionDate,
    };
    waveItems.push(item);
    waveTeamCount += teamCount;
    scheduled.push(item);
  }
  closeWave();

  return {
    startDate,
    completionDate: waves.at(-1)?.completionDate || startDate,
    items: scheduled,
    waves,
  };
}

function orderAreas(areas) {
  const sorted = [...areas].sort((left, right) => {
    const sortDelta = Number(left.sortOrder || 0) - Number(right.sortOrder || 0);
    if (sortDelta) return sortDelta;
    const leftLoad = Number(left.windowUnits || 0) + Number(left.splitUnits || 0);
    const rightLoad = Number(right.windowUnits || 0) + Number(right.splitUnits || 0);
    if (rightLoad !== leftLoad) return rightLoad - leftLoad;
    return Number(left.id || 0) - Number(right.id || 0);
  });
  const emitted = new Set();
  const result = [];
  for (const candidate of sorted) {
    const group = String(candidate.parallelGroupCode || "").trim();
    if (!group) {
      result.push(candidate);
      continue;
    }
    if (emitted.has(group)) continue;
    for (const member of sorted.filter((item) => String(item.parallelGroupCode || "").trim() === group)) {
      result.push(member);
    }
    emitted.add(group);
  }
  return result;
}

function countWorkingDaysInclusive(fromIso, toIso, profile) {
  const from = parseIsoDate(fromIso);
  const to = parseIsoDate(toIso);
  if (!from || !to || from > to) return 0;
  let count = 0;
  for (let cursor = from; cursor <= to; cursor = addCalendarDays(cursor, 1)) {
    if (isWorkingDate(formatIsoDate(cursor), profile)) count += 1;
  }
  return count;
}

function countWorkingSlack(completionIso, deadlineIso, profile) {
  if (completionIso === deadlineIso) return 0;
  if (completionIso < deadlineIso) {
    return countWorkingDaysInclusive(addIsoCalendarDays(completionIso, 1), deadlineIso, profile);
  }
  return -countWorkingDaysInclusive(addIsoCalendarDays(deadlineIso, 1), completionIso, profile);
}

function normalizeWeekdays(value) {
  const source = Array.isArray(value) ? value : [];
  return [...new Set(source.map(Number).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7))];
}

function sortReasons(reasons) {
  return [...new Set(reasons)].sort((left, right) => {
    const leftIndex = REASON_ORDER.indexOf(left);
    const rightIndex = REASON_ORDER.indexOf(right);
    return (leftIndex < 0 ? REASON_ORDER.length : leftIndex)
      - (rightIndex < 0 ? REASON_ORDER.length : rightIndex)
      || left.localeCompare(right);
  });
}

function validIsoDate(value) {
  return Boolean(parseIsoDate(value));
}

function parseIsoDate(value) {
  const normalized = String(value || "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(normalized)) return null;
  const date = new Date(`${normalized}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || formatIsoDate(date) !== normalized) return null;
  return date;
}

function formatIsoDate(date) {
  return date.toISOString().slice(0, 10);
}

function addCalendarDays(date, amount) {
  return new Date(date.getTime() + amount * DAY_MS);
}

function addIsoCalendarDays(isoDate, amount) {
  return formatIsoDate(addCalendarDays(parseIsoDate(isoDate), amount));
}

function round2(value) {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}
