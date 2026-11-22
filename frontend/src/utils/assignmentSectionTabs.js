export const ASSIGNMENT_SECTION_TABS = Object.freeze(['orders', 'policies', 'settings', 'runs']);

export function readAssignmentSectionTab(search = '') {
  const tab = new URLSearchParams(String(search || '').replace(/^\?/, '')).get('tab') || '';
  return ASSIGNMENT_SECTION_TABS.includes(tab) ? tab : 'orders';
}
