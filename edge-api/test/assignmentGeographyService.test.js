import assert from "node:assert/strict";
import { it } from "node:test";
import { createAssignmentCityResolver, readAssignmentGeographyContext } from "../src/services/assignmentGeographyService.js";

// Aggregate spellings from the owner's Zamil export; no customer/order data.
const samples = [
  ['Dammam','dammam'], ['Riyadh','riyadh'], ['Al-hassa','ahsa'], ['Khobar','khobar'],
  ['Jubail','jubail'], ['Qatif','qatif'], ['Jeddah','jeddah'], ['Makkah','makkah'],
  ['Medina','madinah'], ['Buraydah','buraidah'], ['Qassim','qassim'], ['Yanbu','yanbu'],
  ['Dhahran','dhahran'], ['Buqyq','abqaiq'], ['Ras Tanurah','ras_tanura'], ['Taif','taif'], ['Abu arish','abu_arish'],
];
const cities = samples.map(([nameEn, code]) => ({ code, nameEn, aliases: [] }));
// Intentionally use catalog names, not provider aliases, for bridge tests.
cities.find((c) => c.code === 'ahsa').nameEn = 'Al Ahsa';
cities.find((c) => c.code === 'abqaiq').nameEn = 'Abqaiq';
cities.find((c) => c.code === 'madinah').nameEn = 'Madinah';
cities.find((c) => c.code === 'buraidah').nameEn = 'Buraidah';
cities.find((c) => c.code === 'ras_tanura').nameEn = 'Ras Tanura';

it('maps all 17 observed spellings through active catalog identities, including operational Qassim', () => {
  const resolver = createAssignmentCityResolver(cities);
  for (const [city, code] of samples) {
    const result = resolver.resolveOrder({ city });
    assert.equal(result.cityCode, code, city);
    assert.equal(result.action, 'resolved', city);
  }
  assert.equal(resolver.resolveOrder({ city: 'Qassim' }).reasonCode, 'CITY_RESOLVED');
});
it('keeps QAS and Qassim distinct from Buraidah without requiring a caller city code', () => {
  const resolver = createAssignmentCityResolver([
    { code: 'qassim', nameAr: 'القصيم', nameEn: 'Qassim' },
    { code: 'buraidah', nameAr: 'بريدة', nameEn: 'Buraidah' },
  ]);
  for (const city of ['القصيم', 'Qassim', 'QAS', ' qas ']) {
    assert.deepEqual(resolver.resolveOrder({ city }), { action: 'resolved', cityCode: 'qassim', reasonCode: 'CITY_RESOLVED' });
  }
  assert.equal(resolver.resolveOrder({ city: 'بريدة' }).cityCode, 'buraidah');
  assert.equal(resolver.resolveOrder({ city: 'QAS', cityCode: 'buraidah' }).reasonCode, 'CITY_CODE_CONFLICT');
  assert.equal(createAssignmentCityResolver([{ code: 'qassim', isActive: false }]).resolveOrder({ city: 'QAS' }).action, 'review');
  assert.equal(createAssignmentCityResolver([]).resolveOrder({ city: 'QAS' }).action, 'review');
  assert.equal(createAssignmentCityResolver([{ code: 'qassim' }, { code: 'other', aliases: ['QAS'] }]).resolveOrder({ city: 'QAS' }).reasonCode, 'CITY_AMBIGUOUS');
});
it('bridges legacy coverage keys without altering stored keys or raw names', () => {
  const resolver = createAssignmentCityResolver(cities);
  const order = Object.freeze({ city: '  AL-HASSA  ' });
  assert.equal(resolver.resolveCoverageCity('hofuf').cityCode, resolver.resolveOrder(order).cityCode);
  assert.equal(resolver.resolveCoverageCity('bqaiq').cityCode, 'abqaiq');
  assert.equal(order.city, '  AL-HASSA  ');
});
it('rejects absent, unknown, inactive, conflicting and ambiguous geography without guessing', () => {
  const resolver = createAssignmentCityResolver(cities);
  assert.equal(resolver.resolveOrder({}).reasonCode, 'CITY_MISSING');
  assert.equal(resolver.resolveOrder({ city: 'unknown', district: 'Dammam' }).reasonCode, 'CITY_UNKNOWN');
  assert.equal(resolver.resolveOrder({ city: 'Dammam', cityCode: 'riyadh' }).reasonCode, 'CITY_CODE_CONFLICT');
  assert.equal(resolver.resolveOrder({ city: 'Dammam', cityCode: 'deleted' }).reasonCode, 'CITY_CODE_UNKNOWN');
  assert.equal(createAssignmentCityResolver([]).resolveOrder({ city: 'Buqyq' }).cityCode, null);
  const inactive = createAssignmentCityResolver([{ code: 'abqaiq', nameEn: 'Abqaiq', isActive: false }]);
  assert.equal(inactive.resolveOrder({ city: 'Buqyq' }).reasonCode, 'CITY_UNKNOWN');
  const collision = createAssignmentCityResolver([
    { code: 'one', aliases: ['shared'] }, { code: 'two', aliases: ['shared'] },
  ]);
  assert.equal(collision.resolveOrder({ city: 'shared' }).reasonCode, 'CITY_AMBIGUOUS');
  assert.equal(resolver.resolveCoverageCity('east').reasonCode, 'COVERAGE_NOT_CITY');
});
it('uses catalog Arabic aliases and rejects a provider alias colliding with another catalog city', () => {
  const resolver = createAssignmentCityResolver([
    ...cities, { code: 'other', aliases: ['Buqyq'] },
  ]);
  assert.equal(resolver.resolveOrder({ city: 'Buqyq' }).reasonCode, 'CITY_AMBIGUOUS');
  const arabic = createAssignmentCityResolver([{ code: 'ahsa', nameAr: 'الأحساء', aliases: ['الاحساء'] }]);
  assert.equal(arabic.resolveOrder({ city: 'الاحساء' }).cityCode, 'ahsa');
});
it('reads current active catalogs and policy snapshot without mutating either', async () => {
  const snapshot = Object.freeze({ version: 4, policies: [] });
  const db = {
    assignmentPolicies: { readSnapshot: async () => snapshot },
    referenceCatalogs: { listActive: async () => ({ cities }) },
  };
  const result = await readAssignmentGeographyContext(db);
  assert.equal(result.policySnapshot, snapshot);
  assert.equal(result.cityResolver.resolveOrder({ city_code: 'abqaiq' }).cityCode, 'abqaiq');
});
it('fails closed when either context source is incomplete or unavailable', async () => {
  await assert.rejects(readAssignmentGeographyContext({
    assignmentPolicies: { readSnapshot: async () => ({ version: 0 }) },
    referenceCatalogs: { listActive: async () => ({}) },
  }), /incomplete/);
  await assert.rejects(readAssignmentGeographyContext({
    assignmentPolicies: { readSnapshot: async () => { throw new Error('unavailable'); } },
    referenceCatalogs: { listActive: async () => ({ cities }) },
  }), /unavailable/);
});
it('supports the other catalog/legacy-key bridges and snapshots catalog aliases', () => {
  const catalog = [
    { code: 'kharj' }, { code: 'ula' }, { code: 'unayzah' }, { code: 'baha' },
    { code: 'dammam', aliases: ['catalog-owned-alias'] },
  ];
  const resolver = createAssignmentCityResolver(catalog);
  for (const [legacy, code] of [['al_kharj','kharj'],['al_ula','ula'],['unaizah','unayzah'],['al_baha','baha']]) {
    assert.equal(resolver.resolveCoverageCity(legacy).cityCode, code);
  }
  catalog[4].aliases.push('new alias');
  assert.equal(resolver.resolveOrder({ city: 'new alias' }).reasonCode, 'CITY_UNKNOWN');
  assert.throws(() => createAssignmentCityResolver([{ code: 'dammam' }, { code: 'dammam' }]), /Duplicate/);
});
it('rejects inconsistent camelCase and database city code fields', () => {
  const resolver = createAssignmentCityResolver(cities);
  assert.equal(resolver.resolveOrder({ cityCode: 'dammam', city_code: 'riyadh' }).reasonCode, 'CITY_CODE_CONFLICT');
});
