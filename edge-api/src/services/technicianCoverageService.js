const CANONICAL_SOURCE_ALIASES = new Map([
  ['ras tanurah', 'ras_tanura'],
  ['ras tanura', 'ras_tanura'],
  ['rastanura', 'ras_tanura'],
  ['راس تنورة', 'ras_tanura'],
  ['رأس تنورة', 'ras_tanura'],
  ['رأس تنوره', 'ras_tanura'],
]);

export function normalizeTechnicianCoverageAlias(value) {
  const normalized = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ');
  return CANONICAL_SOURCE_ALIASES.get(normalized) || normalized;
}
