import { buildDevicePayloadText, normalizeDeviceCatalog, parseDeviceCatalogText } from './deviceCatalog';

describe('deviceCatalog helpers', () => {
  it('normalizes device catalog entries and removes duplicates', () => {
    expect(normalizeDeviceCatalog(['  مكيف شباك 18000 ', 'مكيف شباك 18000', 'مكيف سبليت 24000'])).toEqual([
      { id: 'device-0', name: 'مكيف شباك 18000' },
      { id: 'device-1', name: 'مكيف سبليت 24000' },
    ]);
  });

  it('parses admin-managed catalog text into usable entries', () => {
    expect(parseDeviceCatalogText('مكيف شباك 18000\n\nمكيف سبليت 24000')).toEqual([
      { id: 'device-0', name: 'مكيف شباك 18000' },
      { id: 'device-1', name: 'مكيف سبليت 24000' },
    ]);
  });

  it('formats selected devices into order text', () => {
    expect(buildDevicePayloadText([
      { name: 'مكيف شباك 18000', quantity: 2 },
      { name: 'مكيف سبليت 24000', quantity: 1 },
    ])).toBe('* 2 X مكيف شباك 18000\n* 1 X مكيف سبليت 24000');
  });
});
