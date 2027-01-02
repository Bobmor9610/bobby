// The plan suggestion of the work projects board, ported from Tarkeeb Pro (planning, fitWorkload,
// haversine). Pure: no I/O and no clock; dates are 'YYYY-MM-DD' strings handled in UTC.

const EARTH_RADIUS_KM = 6371;
const NEARBY_KM = 10;
const FULL_DAY_MINUTES = 600;
const EPSILON = 1e-9;
const FRIDAY = 5;
// The limit of create_work_plan_drafts.
const MAX_ITEMS = 500;

const validCoords = (c) => Number.isFinite(c?.latitude) && Number.isFinite(c?.longitude)
  && Math.abs(c.latitude) <= 90 && Math.abs(c.longitude) <= 180;

/** Great-circle distance in km, or null when either point has no usable coordinates. */
export function haversineKm(a, b) {
  if (!validCoords(a) || !validCoords(b)) return null;
  const rad = (degrees) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * EARTH_RADIUS_KM * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** "14:00–20:00" as a share of a 10-hour day; anything unreadable is the full day. */
export function parseWorkWindow(text) {
  const latin = String(text ?? "").replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 0x0660));
  const match = /^\s*(\d{1,2}):(\d{2})\s*[-–]\s*(\d{1,2}):(\d{2})\s*$/.exec(latin);
  if (!match) return { fraction: 1 };
  const [startHour, startMinute, endHour, endMinute] = match.slice(1).map(Number);
  const start = startHour * 60 + startMinute;
  const end = endHour * 60 + endMinute;
  if (startMinute > 59 || endMinute > 59 || end > 24 * 60 || end <= start) return { fraction: 1 };
  return { fraction: Math.min(1, (end - start) / FULL_DAY_MINUTES) };
}

export function addDays(date, count) {
  const day = new Date(`${date}T00:00:00Z`);
  day.setUTCDate(day.getUTCDate() + count);
  return day.toISOString().slice(0, 10);
}

const isWorkDay = (date, includeFriday) => includeFriday || new Date(`${date}T00:00:00Z`).getUTCDay() !== FRIDAY;

/** The work days among the `days` calendar days starting at fromDate. */
export function planDays(fromDate, days = 7, includeFriday = false) {
  return Array.from({ length: days }, (_, offset) => addDays(fromDate, offset))
    .filter((date) => isWorkDay(date, includeFriday));
}

// Ready first; then the distance to the day's first site (unknown last); then area and id.
function compareSites(anchor) {
  const distance = (site) => haversineKm(anchor, site) ?? Number.MAX_VALUE;
  return (a, b) => Number(b.ready) - Number(a.ready)
    || (anchor ? distance(a) - distance(b) : 0)
    || a.areaId - b.areaId
    || a.id - b.id;
}

// Fills one team's day with at most `room` items. Takes the placed quantities off the sites' lines.
function fillTeamDay(team, date, sites, room) {
  const items = [];
  let budget = 1 - (team.load?.[date] ?? 0);
  let anchor = null;
  // A site is taken once per team-day, so its work window caps the day.
  const tried = new Set();
  const canDo = (line) => line.unplanned > 0 && team.capacities[line.code] > 0;
  while (budget > EPSILON && items.length < room) {
    const [site] = sites
      .filter((s) => !tried.has(s.id) && s.lines.some(canDo)
        && !(anchor && haversineKm(anchor, s) > NEARBY_KM))
      .sort(compareSites(anchor));
    if (!site) break;
    tried.add(site.id);
    let siteBudget = Math.min(budget, parseWorkWindow(site.workWindow).fraction);
    for (const line of site.lines.filter(canDo)) {
      const capacity = team.capacities[line.code];
      const qty = Math.min(line.unplanned, Math.floor(capacity * siteBudget + EPSILON));
      if (qty <= 0 || items.length >= room) continue;
      items.push({ siteId: site.id, teamId: team.id, equipmentTypeCode: line.code, workDate: date, qty });
      line.unplanned -= qty;
      siteBudget -= qty / capacity;
      budget -= qty / capacity;
      anchor ??= site;
    }
    // Nothing can be grouped with a first site that has no coordinates.
    if (anchor && !validCoords(anchor)) break;
  }
  return items;
}

// What is still unplanned after the range, in team-days of an average team, against the teams' work
// days from the end of the range to the target date.
function forecastFor(sites, teams, targetDate, afterRange, includeFriday) {
  let remainingTeamDays = 0;
  let uncovered = false;
  for (const line of sites.flatMap((site) => site.lines)) {
    if (line.unplanned <= 0) continue;
    const capacities = teams.map((team) => team.capacities[line.code]).filter((capacity) => capacity > 0);
    if (!capacities.length) {
      uncovered = true;
      continue;
    }
    remainingTeamDays += line.unplanned / (capacities.reduce((sum, c) => sum + c, 0) / capacities.length);
  }
  const rounded = Math.round(remainingTeamDays * 100) / 100;
  if (!targetDate) return { remainingTeamDays: rounded, workDaysToTarget: null, onTrack: null };
  let workDaysToTarget = 0;
  for (let date = afterRange; date <= targetDate; date = addDays(date, 1)) {
    if (isWorkDay(date, includeFriday)) workDaysToTarget += 1;
  }
  const onTrack = !uncovered && remainingTeamDays <= teams.length * workDaysToTarget + EPSILON;
  return { remainingTeamDays: rounded, workDaysToTarget, onTrack };
}

/** input is the result of read_work_plan_inputs. It is not changed. */
export function suggestWorkPlan(input, { fromDate, days = 7, includeFriday = false }) {
  const sites = input.sites.map((site) => ({ ...site, lines: site.lines.map((line) => ({ ...line })) }));
  const teams = [...input.teams].sort((a, b) => a.id - b.id);
  const items = [];
  for (const date of planDays(fromDate, days, includeFriday)) {
    for (const team of teams) items.push(...fillTeamDay(team, date, sites, MAX_ITEMS - items.length));
  }
  return {
    items,
    unplacedSiteIds: sites.filter((site) => site.lines.some((line) => line.unplanned > 0)).map((site) => site.id),
    forecast: forecastFor(sites, teams, input.targetDate, addDays(fromDate, days), includeFriday),
  };
}
