import axios from 'axios';
import { createRemoteSettingsApi } from './settingsApi';

describe('remote settings API sync contract', () => {
  test('sends smart mode by default and preserves an explicit full mode', async () => {
    const client = axios.create();
    client.defaults.adapter = async (config) => ({
      config,
      data: { sync: { syncMode: JSON.parse(config.data).mode } },
      headers: {},
      status: 200,
      statusText: 'OK',
    });
    const api = createRemoteSettingsApi(client);

    const smart = await api.syncOrderSource('zamil');
    const full = await api.syncOrderSource('zamil', { mode: 'full' });

    expect(smart.config.url).toBe('/admin/order-sources/zamil/sync');
    expect(JSON.parse(smart.config.data)).toEqual({ mode: 'smart' });
    expect(JSON.parse(full.config.data)).toEqual({ mode: 'full' });
  });
});
