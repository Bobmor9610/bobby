import { fieldLabel } from './identityRules';

test('Daftra address keys have Arabic and English labels', () => {
  const expected = { building_no: ['رقم المبنى', 'Building number'], address1: ['اسم الشارع', 'Street name'],
    address2: ['الرقم الإضافي', 'Additional number'], short_address: ['العنوان المختصر', 'Short address'], state: ['الحي', 'District'] };
  for (const [key, [ar, en]] of Object.entries(expected)) {
    expect(fieldLabel(key, true, 'daftra')).toBe(ar);
    expect(fieldLabel(key, false, 'daftra')).toBe(en);
  }
});
