// Section accent by route area (visual system 2026-12-01): the app shell writes the result to
// data-section, and tokens.css maps it to --sec-accent (page header bar colour). Purely visual.
const REPORT_SEGMENTS = ['/operations-date', '/daily-monitoring', '/performance', '/closure-monitor', '/analytics', '/reports'];

export function sectionForPath(pathname = '') {
  const path = String(pathname || '').toLowerCase().replace(/\/+$/, '');
  if (!path) return null;
  if (path.startsWith('/accountant') || path.startsWith('/admin/accounting') || path.startsWith('/admin/finance-settings') || path.includes('/additional-works')) return 'finance';
  if (path.includes('/whatsapp') || path.includes('/complaints')) return 'cs';
  if (REPORT_SEGMENTS.some((segment) => path.includes(segment))) return 'reports';
  if (path.includes('/projects')) return 'projects';
  if (/\/orders(\/|$)/.test(path)) return 'orders';
  if (path.startsWith('/customer-service') || path.startsWith('/admin/customer-service')) return 'cs';
  if (path.startsWith('/operations-manager') || path.startsWith('/admin/operations')) return 'ops';
  return null;
}
