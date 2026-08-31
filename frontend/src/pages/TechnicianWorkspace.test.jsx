import fs from 'fs';
import path from 'path';

describe('technician workspace integration guardrails', () => {
  const source = fs.readFileSync(path.join(__dirname, 'TechnicianWorkspace.jsx'), 'utf8');

  test('keeps order reads lazy outside ordinary order routes', () => {
    expect(source).toContain("!legacyScope && !roleRouteDenied && !['complaints', 'projects', 'team', 'project-tasks', 'announcements', 'account'].includes(requestedSectionKey)");
    expect(source).toContain('useTechnicianOrderList(submittedQuery, { enabled: ordinaryOrdersEnabled })');
    expect(source).toContain("const managerRouteDenied = managerRouteRequested && !isRegionalLead");
    expect(source).toContain('<TechnicianTeamManagement lang={lang} navigate={navigate} />');
    expect(source).toContain('<TechnicianManagerProjects lang={lang} search={location.search} />');
    expect(source).toContain('<TechnicianProjectTasks lang={lang} />');
    expect(source).toContain("String(forcedViewKey || viewKey || '').trim()");
    expect(source).toContain('<ComplaintQueuePanel');
    expect(source).toContain('coreRepository.complaints.listAssignedToManager');
  });

  test('normalizes legacy date paths and never renders them as internal navigation', () => {
    expect(source).toMatch(/navigate\(`\/technician\?scope=\$\{legacyScope\}`, \{ replace: true \}\)/);
    expect(source).not.toContain("path: '/technician/today'");
    expect(source).not.toContain("navigate('/technician/week')");
  });

  test('uses scoped detail reads and never restores search auto-open', () => {
    expect(source).toContain('coreRepository.technicians.getOrderById(orderId');
    expect(source).not.toContain('lastSearchAutoOpenRef');
    expect(source).not.toContain('availablePool[0]');
    expect(source).toContain("title: lang === 'ar' ? 'البحث الشامل في الطلبات' : 'Global order search'");
    expect(source).toContain("createTechnicianOrderQuery({ operationalDate, search })");
    expect(source).toContain('getTechnicianOrderReference');
    expect(source).toContain('getOrderSoId(order)');
    expect(source).toContain('useTechnicianWorkspaceSummary(operationalDate');
  });

  test('preserves closure, projects, photos, and existing atomic assignment actions', () => {
    expect(source).toContain('TechnicianClosureDialog');
    expect(source).toContain('TechnicianOrderCardActions');
    expect(source).toContain('TechnicianManagerProjects');
    expect(source).toContain('uploadProof');
    expect(source).toContain('requestClosure');
    expect(source).toContain('submitClosureOtp');
    expect(source).toContain('coreRepository.orders.update(targetOrder.id');
  });

  test('uploads the selected proof as a file and never serializes it into a data URL', () => {
    expect(source).toContain('uploadProof(selectedOrder.id, optimizedFile)');
    expect(source).toContain('URL.createObjectURL(file)');
    expect(source).toContain("canvas.toBlob");
    expect(source).not.toContain('fileToDataUrl');
    expect(source).not.toContain('optimizedDataUrl');
    expect(source).not.toContain('canvas.toDataURL');
  });
});
