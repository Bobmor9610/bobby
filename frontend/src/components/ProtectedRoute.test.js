import React, { act } from 'react';
import { createRoot } from 'react-dom/client';
import { useAuth } from '../context/AuthContext';
import ProtectedRoute from './ProtectedRoute';

jest.mock('react-router-dom', () => ({
  Navigate: ({ to }) => <div data-navigate-to={to} />,
  useLocation: () => ({ pathname: '/operations-manager' }),
}));

jest.mock('../context/AuthContext', () => ({
  useAuth: jest.fn(),
}));

global.IS_REACT_ACT_ENVIRONMENT = true;

describe('ProtectedRoute initialization', () => {
  it('does not redirect a protected URL while the server session is loading', async () => {
    useAuth.mockReturnValue({
      loading: true,
      token: null,
      user: null,
      permissions: {},
      setActiveRole: jest.fn(),
    });
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);

    await act(async () => root.render(
      <ProtectedRoute allowedRoles={['operations_manager']}>
        <div>protected workspace</div>
      </ProtectedRoute>
    ));

    expect(container.querySelector('[data-navigate-to]')).toBeNull();
    expect(container.textContent).not.toContain('protected workspace');
    expect(container.querySelector('[role="status"]').textContent).toContain('التحقق من الجلسة');

    await act(async () => root.unmount());
    container.remove();
  });
});
