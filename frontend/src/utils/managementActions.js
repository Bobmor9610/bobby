const hasContent = (action) => ['explanation', 'correctiveAction', 'responsiblePerson', 'followUpDate']
  .some((key) => String(action?.[key] ?? '').trim());

// Maps the per-manager action inputs typed on the page to the payload shape
// used both when closing the day and when printing/exporting the report.
// Rows with no content at all are dropped so saving and exporting agree.
export function toManagementActions(managerActions = {}) {
  return Object.entries(managerActions || {})
    .map(([managerKey, action]) => ({ managerTechnicianId: Number(managerKey) || null, ...action }))
    .filter(hasContent);
}

// Export view: the latest saved snapshot's actions, overridden per manager by
// any non-blank action currently typed on the page.
export function mergeManagementActions(savedActions = [], liveActionsByKey = {}) {
  const live = toManagementActions(liveActionsByKey);
  const liveIds = new Set(live.map((action) => String(action.managerTechnicianId)));
  const saved = (savedActions || []).filter((action) => hasContent(action) && !liveIds.has(String(action.managerTechnicianId)));
  return [...saved, ...live];
}
