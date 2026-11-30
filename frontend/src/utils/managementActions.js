// Maps the per-manager action inputs typed on the page to the payload shape
// used both when closing the day and when printing/exporting the report.
export function toManagementActions(managerActions = {}) {
  return Object.entries(managerActions || {}).map(([managerKey, action]) => ({ managerTechnicianId: Number(managerKey) || null, ...action }));
}
