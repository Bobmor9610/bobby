import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import coreRepository from '../repositories/coreRepository';
import ProjectAccessAuditPanel from './ProjectAccessAuditPanel';

jest.mock('../repositories/coreRepository', () => ({
  __esModule: true,
  default: { projects: {
    listUploaderAccess: jest.fn(),
    setUploaderAccess: jest.fn(),
    listProjectAudit: jest.fn(),
  } },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

async function flush() { await new Promise((resolve) => setTimeout(resolve, 0)); }

test('shows project-scoped uploader grants and only the selected project audit rows', async () => {
  coreRepository.projects.listUploaderAccess.mockResolvedValue({
    uploaders: [{ id: 51, name: 'Sheet Operator', email: 'sheet@example.test' }],
    access: [{ id: 4, user_id: 51, status: 'active', version: 2, users: { name: 'Sheet Operator', email: 'sheet@example.test' } }],
  });
  coreRepository.projects.listProjectAudit.mockResolvedValue({
    auditEntries: [{ id: 8, action: 'publish', actor_name: 'Admin', target_label: 'Version 3', created_at: '2026-08-25T10:00:00Z', metadata_json: { projectId: 7 } }],
    page: 1,
    pageSize: 50,
    total: 1,
    totalPages: 1,
  });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);

  await act(async () => { root.render(<ProjectAccessAuditPanel lang="en" projectId={7} />); await flush(); });

  expect(container.textContent).toContain('Project uploader access');
  expect(container.textContent).toContain('Sheet Operator');
  expect(container.textContent).toContain('Project audit trail');
  expect(container.textContent).toContain('Version 3');
  expect(coreRepository.projects.listUploaderAccess).toHaveBeenCalledWith(7);
  expect(coreRepository.projects.listProjectAudit).toHaveBeenCalledWith(7, { page: 1, pageSize: 50, action: '' });
  await act(async () => root.unmount()); container.remove();
});

test('revokes an uploader with the server version then refreshes access and audit', async () => {
  coreRepository.projects.listUploaderAccess.mockResolvedValue({
    uploaders: [],
    access: [{ id: 4, user_id: 51, status: 'active', version: 2, users: { name: 'Sheet Operator', email: 'sheet@example.test' } }],
  });
  coreRepository.projects.listProjectAudit.mockResolvedValue({ auditEntries: [], page: 1, pageSize: 50, total: 0, totalPages: 0 });
  coreRepository.projects.setUploaderAccess.mockResolvedValue({ access: { id: 4, version: 3 } });
  const container = document.createElement('div'); document.body.appendChild(container); const root = createRoot(container);
  await act(async () => { root.render(<ProjectAccessAuditPanel lang="en" projectId={7} />); await flush(); });
  const revoke = [...container.querySelectorAll('button')].find((item) => item.textContent.trim() === 'Revoke');

  await act(async () => { revoke.click(); await flush(); });

  expect(coreRepository.projects.setUploaderAccess).toHaveBeenCalledWith(7, {
    userId: 51,
    status: 'revoked',
    expectedVersion: 2,
  });
  expect(coreRepository.projects.listUploaderAccess).toHaveBeenCalledTimes(2);
  expect(coreRepository.projects.listProjectAudit).toHaveBeenCalledTimes(2);
  await act(async () => root.unmount()); container.remove();
});
