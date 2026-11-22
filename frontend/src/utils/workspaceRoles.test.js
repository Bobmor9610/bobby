import {
  getWorkspaceBasePath,
  getWorkspaceRoleLabel,
  getWorkspaceRolesForSwitcher,
  toggleManagedRole,
} from './workspaceRoles';

describe('accountant workspace role', () => {
  it('routes to the accountant workspace with bilingual labels', () => {
    expect(getWorkspaceBasePath('accountant')).toBe('/accountant');
    expect(getWorkspaceRoleLabel('accountant', 'ar')).toBe('المحاسب');
    expect(getWorkspaceRoleLabel('accountant', 'en')).toBe('Accountant');
  });

  it('is offered by the workspace switcher', () => {
    expect(getWorkspaceRolesForSwitcher(['accountant', 'unknown'])).toEqual(['accountant']);
  });
});

describe('toggleManagedRole', () => {
  it('adds and removes ordinary roles', () => {
    expect(toggleManagedRole(['customer'], 'admin')).toEqual(['customer', 'admin']);
    expect(toggleManagedRole(['customer', 'admin'], 'admin')).toEqual(['customer']);
  });

  it('keeps accountant and technician mutually exclusive', () => {
    expect(toggleManagedRole(['technician', 'customer'], 'accountant')).toEqual(['customer', 'accountant']);
    expect(toggleManagedRole(['accountant'], 'technician')).toEqual(['technician']);
  });
});
