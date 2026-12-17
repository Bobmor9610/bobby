import { PAGE_GUIDES, getWorkspaceGuide, resolveWorkspaceGuideKey } from './workspaceGuides';

describe('resolveWorkspaceGuideKey', () => {
  it.each([
    ['/admin', 'admin-home'],
    ['/admin/accounts', 'admin-accounts'],
    ['/admin/audit-logs', 'admin-system'],
    ['/admin/operations', 'operations-board'],
    ['/admin/operations/orders', 'operations-orders'],
    ['/admin/operations/orders/42', 'operations-order'],
    ['/admin/operations/returns', 'operations-returns'],
    ['/admin/operations/customer-service-orders', 'cs-orders'],
    ['/admin/excel-import', 'excel-sync'],
    ['/admin/closure-monitor', 'closure-monitor'],
    ['/admin/field-guide', 'field-guide'],
    ['/operations-manager/field-guide', 'field-guide'],
    ['/admin/complaints/new', 'cs-new-complaint'],
    ['/admin/customer-service/zamil', 'cs-zamil'],
    ['/admin/customer-file/0500000000', 'customer-file-page'],
    ['/admin/projects', 'projects-list'],
    ['/admin/projects/new', 'project-setup'],
    ['/admin/projects/7', 'project-workspace'],
    ['/admin/projects/7/schools/3', 'project-school'],
    ['/operations-manager', 'operations-board'],
    ['/operations-manager/assignments', 'operations-assignments'],
    ['/operations-manager/operations-date', 'end-of-day'],
    ['/operations-manager/complaints', 'cs-complaints'],
    ['/operations-manager/system-control', 'system-control'],
    ['/operations-manager/technician-file/9', 'technician-file-page'],
    ['/customer-service', 'cs-follow-up'],
    ['/customer-service/new-order', 'cs-new-order'],
    ['/customer-service/interactions', 'cs-interactions'],
    ['/customer-service/returns', 'cs-returns'],
    ['/excel-uploader', 'excel-sync'],
    ['/excel-uploader/projects/7', 'project-workspace'],
    ['/accountant', 'accounting-home'],
    ['/accountant/additional-works', 'accounting-additional-works'],
    ['/accountant/requests', 'finance-requests'],
    ['/accountant/requests/12', 'finance-requests'],
    ['/accountant/customers', 'finance-customers'],
    ['/accountant/bank', 'finance-bank'],
    ['/accountant/contractors', 'finance-contractors'],
    ['/accountant/reports', 'finance-reports'],
    ['/accountant/installations', 'finance-installations'],
    ['/accountant/installations/claims', 'finance-installations'],
    ['/admin/finance-settings', 'finance-settings'],
    ['/technician', 'tech-home'],
    ['/technician/closure', 'tech-closure'],
    ['/technician/projects', 'tech-projects'],
    ['/technician/project-tasks', 'tech-project-tasks'],
    ['/technician/orders/5', 'tech-order'],
    ['/technician/orders/5/additional-works', 'tech-additional-work-new'],
    ['/technician/additional-works', 'tech-additional-works'],
    ['/technician/projects/7/schools/3', 'project-school'],
    ['/customer', 'customer-portal'],
  ])('maps %s to %s', (pathname, key) => {
    expect(resolveWorkspaceGuideKey(pathname)).toBe(key);
  });

  it('returns an empty key outside workspaces', () => {
    expect(resolveWorkspaceGuideKey('/about')).toBe('');
  });
});

describe('guide content', () => {
  it('has complete Arabic and English copy for every page', () => {
    Object.entries(PAGE_GUIDES).forEach(([key, guide]) => {
      ['ar', 'en'].forEach((lang) => {
        const page = guide[lang];
        expect({ key, lang, ok: Boolean(page?.title && page.purpose) }).toEqual({ key, lang, ok: true });
        ['steps', 'warnings', 'tips', 'navigation', 'mobile'].forEach((field) => {
          expect({ key, lang, field, ok: Array.isArray(page[field]) && page[field].length > 0 }).toEqual({ key, lang, field, ok: true });
        });
      });
    });
  });

  it('keeps assignment execution and physical return handling explicit in both languages', () => {
    const assignmentAr = PAGE_GUIDES['operations-assignments'].ar;
    const assignmentEn = PAGE_GUIDES['operations-assignments'].en;
    expect(assignmentAr.warnings.join(' ')).toContain('حفظ الإعدادات ليس تنفيذًا');
    expect(assignmentEn.warnings.join(' ')).toContain('Saving settings does not run assignment');
    expect(assignmentEn.purpose).toContain('technician manager');
    ['ar', 'en'].forEach((lang) => {
      const warnings = PAGE_GUIDES['operations-returns'][lang].warnings.join(' ');
      expect(warnings).toContain('Return Request');
      expect(warnings).toContain('Return Request Accepted');
    });
  });

  it('adds the project section note from the query string', () => {
    const guide = getWorkspaceGuide({ pathname: '/admin/projects/7', search: '?section=registry', role: 'admin', lang: 'en' });
    expect(guide.page.title).toBe('Project workspace');
    expect(guide.sectionNote).toMatch(/School registry/);
    expect(guide).not.toHaveProperty('role');
  });
});
