// edge-api/test/customerIdentity.test.js
import assert from "node:assert/strict";
import test from "node:test";
import { DAFTRA_IDENTITY_KEYS, accountIdentity, buildDaftraPut, diffFields, identityFingerprint, isSuspended, normalizeIdentity,
  pickDaftraIdentity, toDaftraIdentity } from "../src/services/customerIdentity.js";

const GOOD = { legalName: " شركة [CHECK] ", legalNameEn: "", tradeName: "", vatNumber: "399990000000113", taxGroupVatNumber: "",
  crNumber: "7010000011", nationalAddress: { buildingNumber: "4416", street: "شارع 11", district: "الصناعية الأولى", city: "الدمام",
    postalCode: "32234", additionalNumber: "7590", shortAddress: "EDGA4416" } };

test("normalizeIdentity trims, converts Arabic digits and accepts a complete identity", () => {
  const { value, errors } = normalizeIdentity({ ...GOOD, crNumber: "٧٠١٠٠٠٠٠١١" });
  assert.deepEqual(errors, {});
  assert.equal(value.legalName, "شركة [CHECK]");
  assert.equal(value.crNumber, "7010000011");
  assert.equal(value.taxGroupVatNumber, null);
  assert.equal(value.nationalAddress.shortAddress, "EDGA4416");
});

test("normalizeIdentity reports every missing or invalid field by name", () => {
  const { errors } = normalizeIdentity({ legalName: "x", vatNumber: "300", crNumber: "", taxGroupVatNumber: "12",
    nationalAddress: { buildingNumber: "44", street: "", district: "d", city: "c", postalCode: "1", additionalNumber: "", shortAddress: "abc" } });
  assert.deepEqual(errors, { legalName: "invalid", vatNumber: "invalid", crNumber: "required", taxGroupVatNumber: "invalid",
    "nationalAddress.buildingNumber": "invalid", "nationalAddress.street": "required", "nationalAddress.postalCode": "invalid",
    "nationalAddress.additionalNumber": "required", "nationalAddress.shortAddress": "invalid" });
  assert.equal(normalizeIdentity(null).errors.legalName, "required");
});

test("toDaftraIdentity maps the dedicated Saudi address fields", () => {
  const d = toDaftraIdentity(normalizeIdentity(GOOD).value);
  assert.deepEqual(Object.keys(d).sort(), [...DAFTRA_IDENTITY_KEYS].sort());
  assert.deepEqual(d, { business_name: "شركة [CHECK]", bn1: "399990000000113", bn2: "7010000011", building_no: "4416", address1: "شارع 11",
    address2: "7590", short_address: "EDGA4416", state: "الصناعية الأولى", city: "الدمام", postal_code: "32234", country_code: "SA" });
  const noShort = normalizeIdentity({ ...GOOD, nationalAddress: { ...GOOD.nationalAddress, shortAddress: "" } }).value;
  assert.equal(toDaftraIdentity(noShort).short_address, "");
});

test("pickDaftraIdentity handles the bare record and the { Client } shape (callers unwrap data) and ignores other fields", () => {
  const raw = { id: 5, business_name: " A ", bn1: "399990000000113", email: "x@y", balance: 9 };
  for (const shape of [raw, { Client: raw }]) {
    const p = pickDaftraIdentity(shape);
    assert.equal(p.business_name, "A");
    assert.equal(p.email, undefined);
    assert.equal(p.address1, "");
  }
});

test("pickDaftraIdentity reads building_no, short_address and state", () => {
  const p = pickDaftraIdentity({ Client: { building_no: " 4416", short_address: "EDGA4416", state: " \u200bحي", secondary_building_no: "9" } });
  assert.deepEqual([p.building_no, p.short_address, p.state, p.secondary_building_no], ["4416", "EDGA4416", "حي", undefined]);
});

test("zero-width characters Daftra prepends to addresses are stripped everywhere", async () => {
  assert.equal(pickDaftraIdentity({ address1: " \u200b1234 شارع" }).address1, "1234 شارع");
  assert.equal(pickDaftraIdentity({ address2: "a\u200cb\u200dc\u2060d\ufeffe  f" }).address2, "abcde f");
  const prefixed = { business_name: "A", address1: " \u200b1234 شارع" };
  const plain = { business_name: "A", address1: "1234 شارع" };
  assert.equal(await identityFingerprint(prefixed), await identityFingerprint(plain));
  assert.deepEqual(diffFields(prefixed, plain), []);
});

test("diffFields lists changed keys only, in key order", () => {
  assert.deepEqual(diffFields({ a: "1", b: "2" }, { a: "1", b: "3", c: "" }), [{ field: "b", from: "2", to: "3" }]);
  assert.deepEqual(diffFields({ a: "1" }, { a: "1" }), []);
});

test("buildDaftraPut keeps every other field, drops read-only keys and replaces approved fields", () => {
  const raw = { id: 5, created: "x", modified: "y", site_id: 9, business_name: "Old", email: "keep@x.test", notes: "keep", bn1: "",
    extra_details: "{\"identifier_type\":\"CRN\"}", ClientAddress: [{ id: 1, address1: "keep" }] };
  const body = buildDaftraPut({ Client: raw }, { business_name: "New", bn1: "399990000000113" });
  assert.deepEqual(body, { Client: { business_name: "New", email: "keep@x.test", notes: "keep", bn1: "399990000000113",
    extra_details: "{\"identifier_type\":\"CRN\"}", ClientAddress: [{ id: 1, address1: "keep" }] } });
  assert.equal(body.Client.extra_details, raw.extra_details);
  assert.ok(!("site_id" in body.Client));
  assert.throws(() => buildDaftraPut(raw, { email: "x" }), /DAFTRA_PAYLOAD_KEY/);
});

test("buildDaftraPut carries building_no and short_address from the approved identity and keeps secondary_* fields", () => {
  const raw = { id: 5, business_name: "Old", building_no: "1", address1: "old", address2: "2", short_address: "OLDX1111", state: "x",
    secondary_building_no: "77", secondary_address1: "ship", secondary_short_address: "SECO2222", email: "keep@x.test" };
  const approved = toDaftraIdentity(normalizeIdentity(GOOD).value);
  const { Client } = buildDaftraPut(raw, approved);
  assert.deepEqual([Client.building_no, Client.address1, Client.address2, Client.short_address, Client.state], ["4416", "شارع 11", "7590", "EDGA4416", "الصناعية الأولى"]);
  assert.deepEqual([Client.secondary_building_no, Client.secondary_address1, Client.secondary_short_address, Client.email], ["77", "ship", "SECO2222", "keep@x.test"]);
  assert.ok(!("id" in Client));
});

test("identityFingerprint is stable under key order and changes with a value", async () => {
  const a = await identityFingerprint({ bn1: "1", business_name: "A" });
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.equal(a, await identityFingerprint({ business_name: "A", bn1: "1" }));
  assert.notEqual(a, await identityFingerprint({ business_name: "B", bn1: "1" }));
});

test("isSuspended and accountIdentity", () => {
  assert.equal(isSuspended({ suspend: "1" }), true);
  assert.equal(isSuspended({ Client: { suspend: 0 } }), false);
  assert.equal(isSuspended({}), false);
  const acct = { legalName: "A", legalNameEn: "", tradeName: "", vatNumber: "399990000000113", crNumber: null, taxGroupVatNumber: null,
    nationalAddress: null };
  assert.equal(accountIdentity(acct).crNumber, "");
  assert.equal(accountIdentity(acct).nationalAddress.city, "");
});

test("normalizeIdentity rejects objects and arrays instead of stringifying them", () => {
  const { errors } = normalizeIdentity({ ...GOOD, legalName: {}, tradeName: ["x"], vatNumber: [399990000000113], crNumber: {},
    nationalAddress: { ...GOOD.nationalAddress, street: {}, postalCode: ["32234"] } });
  assert.deepEqual(errors, { legalName: "invalid", tradeName: "invalid", vatNumber: "invalid", crNumber: "invalid",
    "nationalAddress.street": "invalid", "nationalAddress.postalCode": "invalid" });
  assert.deepEqual(normalizeIdentity({ ...GOOD, crNumber: 7010000011 }).errors, {});
});

test("digit fields drop zero-width characters and convert Eastern Arabic-Indic digits", () => {
  const { value, errors } = normalizeIdentity({ ...GOOD, vatNumber: "3999\u200b90000000113", crNumber: "۷۰۱۰۰۰۰۰۱۱" });
  assert.deepEqual(errors, {});
  assert.equal(value.vatNumber, "399990000000113");
  assert.equal(value.crNumber, "7010000011");
});
