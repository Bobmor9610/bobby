import axios from 'axios';
import { createRemoteAccountApi } from './accountApi';

describe('remote account API contract', () => {
  test('uses the cookie-only browser login route without auth invalidation', async () => {
    const client = axios.create();
    client.defaults.adapter = async (config) => ({
      config,
      data: { user: { id: 'user-12', role: 'operations_manager' } },
      headers: {},
      status: 200,
      statusText: 'OK',
    });
    const accountApi = createRemoteAccountApi(client);

    const response = await accountApi.login('ops@example.com', 'password', 'operations_manager');

    expect(response.config.url).toBe('/auth/browser/login');
    expect(response.config.skipAuthInvalidation).toBe(true);
    expect(response.config.skipAuthRefresh).toBe(true);
    expect(JSON.parse(response.config.data)).toEqual({
      email: 'ops@example.com',
      password: 'password',
      workspaceRole: 'operations_manager',
    });
  });

  test('uses the managed account delete contract', async () => {
    const client = axios.create();
    client.defaults.adapter = async (config) => ({
      config,
      data: { message: 'User deleted' },
      headers: {},
      status: 200,
      statusText: 'OK',
    });
    const accountApi = createRemoteAccountApi(client);

    const response = await accountApi.deleteUser(42);

    expect(response.config.method).toBe('delete');
    expect(response.config.url).toBe('/admin/users/42');
  });

  test('sends the forced password change through the cookie session route', async () => {
    const client = axios.create();
    client.defaults.adapter = async (config) => ({ config, data: { passwordChanged: true }, headers: {}, status: 200, statusText: 'OK' });
    const accountApi = createRemoteAccountApi(client);
    const response = await accountApi.changePassword('NewPassword1!', 'NewPassword1!');
    expect(response.config.url).toBe('/auth/password');
    expect(response.config.skipAuthInvalidation).toBe(true);
    expect(JSON.parse(response.config.data)).toEqual({ newPassword: 'NewPassword1!', confirmPassword: 'NewPassword1!' });
  });
});
