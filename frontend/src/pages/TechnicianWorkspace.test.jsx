import fs from 'fs';
import path from 'path';

describe('technician workspace integration guardrails', () => {
  const source = fs.readFileSync(path.join(__dirname, 'TechnicianWorkspace.jsx'), 'utf8');

  test('keeps order reads lazy outside ordinary order routes', () => {
    expect(source).toContain("!['projects', 'team', 'announcements', 'account'].includes(requestedSectionKey)");
    expect(source).toContain('useTechnicianOrderList(submittedQuery, { enabled: ordinaryOrdersEnabled })');
  });

  test('uses scoped detail reads and never restores search auto-open', () => {
    expect(source).toContain('coreRepository.technicians.getOrderById(orderId');
    expect(source).not.toContain('lastSearchAutoOpenRef');
    expect(source).not.toContain('availablePool[0]');
    expect(source).toContain("submit: lang === 'ar' ? 'ابحث' : 'Search'");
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
});
