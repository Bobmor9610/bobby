import { formFromProfile, formFromSettings, profileErrors, profilePayload, settingsErrors, settingsPayload } from './financeSettingsRules';

const valid = () => ({ legalNameAr: 'شركة التركيب', legalNameEn: 'Install Co', brandNameAr: '', vatNumber: '313011062100003', crNumber: '7050108765',
  addressLine: 'حي الغدير', city: 'سيهات', postalCode: '32451', phone: '', email: '' });

test('a complete profile has no errors and the optional fields may stay empty', () => {
  expect(profileErrors(valid(), true)).toEqual({});
  expect(profileErrors({ ...valid(), postalCode: '' }, true)).toEqual({});
});

test.each([
  ['legalNameAr', 'ا'], ['legalNameEn', ' x '], ['addressLine', 'ab'], ['city', 'س'], ['vatNumber', '313011062100004'], ['vatNumber', '31301106210000'],
  ['crNumber', '705010876'], ['crNumber', '70501087655'], ['postalCode', '3245'], ['postalCode', '324511'], ['postalCode', '3245a'],
])('rejects %s = %j with its own Arabic message', (field, value) => {
  const errors = profileErrors({ ...valid(), [field]: value }, true);
  expect(Object.keys(errors)).toEqual([field]);
  expect(errors[field]).toMatch(/[؀-ۿ]/);
});

test('length caps mirror the SQL columns', () => {
  expect(profileErrors({ ...valid(), legalNameAr: 'ا'.repeat(301) }, true).legalNameAr).toBeTruthy();
  expect(profileErrors({ ...valid(), legalNameAr: 'ا'.repeat(300) }, true).legalNameAr).toBeUndefined();
  expect(profileErrors({ ...valid(), brandNameAr: 'ا'.repeat(121) }, true).brandNameAr).toBeTruthy();
  expect(profileErrors({ ...valid(), phone: '1'.repeat(41) }, true).phone).toBeTruthy();
  expect(profileErrors({ ...valid(), email: `${'a'.repeat(200)}@x.sa` }, true).email).toBeTruthy();
  expect(profileErrors({ ...valid(), city: 'س'.repeat(121) }, true).city).toBeTruthy();
});

test('the payload carries exactly the ten keys, trimmed, with Arabic-Indic digits mapped to Latin', () => {
  const payload = profilePayload({ ...valid(), legalNameAr: '  شركة  ', vatNumber: '٣١٣٠١١٠٦٢١٠٠٠٠٣', crNumber: ' 7050108765 ', postalCode: '٣٢٤٥١', email: ' a@b.sa ' });
  expect(Object.keys(payload).sort()).toEqual(['addressLine', 'brandNameAr', 'city', 'crNumber', 'email', 'legalNameAr', 'legalNameEn', 'phone', 'postalCode', 'vatNumber']);
  expect(payload).toMatchObject({ legalNameAr: 'شركة', vatNumber: '313011062100003', crNumber: '7050108765', postalCode: '32451', email: 'a@b.sa' });
});

test('formFromProfile never seeds a company identity and fills only what is stored', () => {
  expect(formFromProfile({ configured: false }).legalNameAr).toBe('');
  expect(formFromProfile({ configured: true, legalNameAr: 'س', postalCode: null, phone: '1' })).toMatchObject({ legalNameAr: 'س', postalCode: '', phone: '1' });
});

test('threshold: two decimals, padded, never rounded; zero is allowed', () => {
  expect(settingsErrors({ payoutOwnerThreshold: '10', lateCollectionMinutes: '30' }, true)).toEqual({});
  expect(settingsErrors({ payoutOwnerThreshold: '0', lateCollectionMinutes: '30' }, true)).toEqual({});
  expect(settingsErrors({ payoutOwnerThreshold: '١٠٫٥', lateCollectionMinutes: '30' }, true)).toEqual({});
  expect(settingsErrors({ payoutOwnerThreshold: '1.234', lateCollectionMinutes: '30' }, true).payoutOwnerThreshold).toBeTruthy();
  expect(settingsErrors({ payoutOwnerThreshold: '-1', lateCollectionMinutes: '30' }, true).payoutOwnerThreshold).toBeTruthy();
  expect(settingsErrors({ payoutOwnerThreshold: '', lateCollectionMinutes: '30' }, true).payoutOwnerThreshold).toBeTruthy();
  expect(settingsErrors({ payoutOwnerThreshold: '12345678901', lateCollectionMinutes: '30' }, true).payoutOwnerThreshold).toBeTruthy();
});

test.each([['0', true], ['1', false], ['1440', false], ['1441', true], ['1.5', true], ['abc', true], ['', true], ['-5', true]])(
  'late-collection minutes %j is invalid=%s (SQL: 1 to 1440, integer)', (value, bad) => {
    expect(Boolean(settingsErrors({ payoutOwnerThreshold: '0.00', lateCollectionMinutes: value }, true).lateCollectionMinutes)).toBe(bad);
  });

test('settings payload: normalized threshold text and an integer number of minutes', () => {
  expect(settingsPayload({ version: 3, payoutOwnerThreshold: '10.5', lateCollectionMinutes: '٤٥' }))
    .toEqual({ expectedVersion: 3, payoutOwnerThreshold: '10.50', lateCollectionMinutes: 45 });
  expect(formFromSettings({ version: 2, payoutOwnerThreshold: '0.00', lateCollectionMinutes: 30 })).toEqual({ version: 2, payoutOwnerThreshold: '0.00', lateCollectionMinutes: '30' });
});
