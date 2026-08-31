import { normalizeUser } from './AuthContext';

describe('normalizeUser system authority display hint', () => {
  it('keeps only the one supported authority from the server user', () => {
    expect(normalizeUser({
      role: 'admin',
      workspaceRoles: ['admin'],
      systemAuthorities: ['system_owner', 'system_owner', 'unknown'],
    })).toMatchObject({
      role: 'admin',
      systemAuthorities: ['system_owner'],
    });
  });

  it('uses an empty authority list when the server user does not include one', () => {
    expect(normalizeUser({
      role: 'admin',
      workspaceRoles: ['admin'],
    }).systemAuthorities).toEqual([]);
  });

  it('does not add an authority from browser storage that is absent from the server user', () => {
    window.sessionStorage.setItem('authUser', JSON.stringify({
      systemAuthorities: ['system_owner'],
    }));
    window.localStorage.setItem('systemAuthorities', JSON.stringify(['system_owner']));

    expect(normalizeUser({
      role: 'admin',
      workspaceRoles: ['admin'],
    }).systemAuthorities).toEqual([]);
  });
});
