import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { authService } from '../services/api';
import { AuthProvider, useAuth } from './AuthContext';

jest.mock('../services/api', () => ({
  authService: {
    getSession: jest.fn(),
    login: jest.fn(),
    logout: jest.fn(),
  },
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

function AuthState() {
  const { loading, token, user } = useAuth();
  return (
    <div
      data-loading={String(loading)}
      data-token={token || ''}
      data-user-email={user?.email || ''}
      data-user-role={user?.role || ''}
    />
  );
}

async function renderAuthProvider() {
  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <AuthProvider>
        <AuthState />
      </AuthProvider>
    );
  });
  return { container, root };
}

describe('AuthProvider session initialization', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    window.localStorage.clear();
    jest.clearAllMocks();
  });

  it('waits for the server session and restores the authenticated user', async () => {
    let resolveSession;
    authService.getSession.mockReturnValue(new Promise((resolve) => {
      resolveSession = resolve;
    }));

    const { container, root } = await renderAuthProvider();
    const state = container.firstElementChild;

    expect(authService.getSession).toHaveBeenCalledTimes(1);
    expect(state.dataset.loading).toBe('true');
    expect(state.dataset.token).toBe('');

    await act(async () => {
      resolveSession({
        data: {
          user: {
            id: 'user-12',
            email: 'ops@example.com',
            name: 'Operations User',
            role: 'operations_manager',
            workspaceRoles: ['operations_manager'],
            status: 'active',
          },
        },
      });
    });

    expect(state.dataset.loading).toBe('false');
    expect(state.dataset.token).toBe('cookie-session');
    expect(state.dataset.userEmail).toBe('ops@example.com');
    expect(state.dataset.userRole).toBe('operations_manager');

    await act(async () => root.unmount());
    container.remove();
  });

  it('treats a missing server session as anonymous and removes stale browser auth state', async () => {
    window.sessionStorage.setItem('authUser', JSON.stringify({
      id: 'stale-user',
      email: 'stale@example.com',
      role: 'admin',
      workspaceRoles: ['admin'],
    }));
    authService.getSession.mockRejectedValue({ response: { status: 401 } });

    const { container, root } = await renderAuthProvider();
    const state = container.firstElementChild;

    expect(state.dataset.loading).toBe('false');
    expect(state.dataset.token).toBe('');
    expect(state.dataset.userEmail).toBe('');
    expect(window.sessionStorage.getItem('authUser')).toBeNull();

    await act(async () => root.unmount());
    container.remove();
  });
});
