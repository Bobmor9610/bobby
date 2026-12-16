import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALRAJHI_DEFAULT_PROFILE, MAX_STATEMENT_BYTES, normalizeHeader, parseBankStatementCsv, parseDate, parseMoney, prepareBankStatementImport,
} from '../src/services/bankStatementCsv.js';

const utf8 = (text) => new TextEncoder().encode(text);

test('parseMoney reads separators, Arabic digits and negative forms', () => {
  assert.equal(parseMoney('1,234.50'), 123450);
  assert.equal(parseMoney('١٬٢٣٤٫٥٠'), 123450);
  assert.equal(parseMoney('(50.00)'), -5000);
  assert.equal(parseMoney('50.00-'), -5000);
  assert.equal(parseMoney('-7'), -700);
  assert.equal(parseMoney('12.5 SAR'), 1250);
  assert.equal(parseMoney(''), null);
  assert.ok(Number.isNaN(parseMoney('12.345')));
  assert.ok(Number.isNaN(parseMoney('abc')));
});

test('parseDate honours the profile order and refuses Hijri years', () => {
  assert.deepEqual(parseDate('05/12/2026'), { value: '2026-12-05' });
  assert.deepEqual(parseDate('12/05/2026', 'MDY'), { value: '2026-12-05' });
  assert.deepEqual(parseDate('2026-12-05 10:31'), { value: '2026-12-05' });
  assert.deepEqual(parseDate('٠٥/١٢/٢٠٢٦'), { value: '2026-12-05' });
  assert.deepEqual(parseDate('05/06/1448'), { error: 'DATE_HIJRI_UNSUPPORTED' });
  assert.deepEqual(parseDate('31/02/2026'), { error: 'DATE_INVALID' });
});

test('normalizeHeader folds case, spaces and Arabic letter forms', () => {
  assert.equal(normalizeHeader(' Reference No. '), 'referenceno');
  assert.equal(normalizeHeader('إيداع'), normalizeHeader('ايداع'));
});

test('credit/debit export with a preamble and a forward balance chain', () => {
  const csv = [
    'Account Statement,,,,,',
    'Account,SA00 0000,,,,',
    'Date,Description,Reference,Debit,Credit,Balance',
    '05/12/2026,Transfer from ZAMIL,CLM-2026-000001,,345.00,1345.00',
    '06/12/2026,Fees,FEE1,"1,000.00",,345.00',
    '07/12/2026,"Transfer, ACME",TRF9,,10.50,355.50',
  ].join('\r\n');
  const r = parseBankStatementCsv(utf8(csv));
  assert.deepEqual(r.errors, []);
  assert.equal(r.lines.length, 3);
  assert.deepEqual(r.lines[0], { lineNo: 4, direction: 'in', valueDate: '2026-12-05', amount: '345.00', reference: 'CLM-2026-000001',
    counterparty: '', description: 'Transfer from ZAMIL', balance: '1345.00' });
  assert.equal(r.lines[1].direction, 'out');
  assert.equal(r.lines[1].amount, '1000.00');
  assert.equal(r.lines[2].description, 'Transfer, ACME');
  assert.equal(r.openingBalance, '1000.00');
  assert.equal(r.closingBalance, '355.50');
  assert.equal(r.balanceOrder, 'file');
});

test('Arabic headers, semicolons, newest-first order', () => {
  const csv = ['التاريخ;البيان;المرجع;مدين;دائن;الرصيد', '07/12/2026;حوالة;R2;;100.00;300.00', '06/12/2026;حوالة;R1;;200.00;200.00'].join('\n');
  const r = parseBankStatementCsv(utf8('﻿' + csv));
  assert.deepEqual(r.errors, []);
  assert.equal(r.balanceOrder, 'reversed');
  assert.equal(r.openingBalance, '0.00');
  assert.equal(r.closingBalance, '300.00');
});

test('a broken balance chain is a warning, not an error', () => {
  const csv = ['Date,Amount,Balance', '05/12/2026,100.00,100.00', '06/12/2026,50.00,999.00'].join('\n');
  const r = parseBankStatementCsv(utf8(csv));
  assert.deepEqual(r.errors, []);
  assert.deepEqual(r.warnings, [{ row: 0, code: 'BALANCE_CHAIN_BROKEN' }]);
  assert.equal(r.openingBalance, null);
  assert.equal(r.balanceOrder, 'unavailable');
});

test('signed amount column, zero rows skipped, row errors reported', () => {
  const csv = ['Date,Amount,Reference', '05/12/2026,-20.00,A', '05/12/2026,0.00,OPEN', '05/12/2026,x,B', '31/02/2026,5.00,C'].join('\n');
  const r = parseBankStatementCsv(utf8(csv));
  assert.equal(r.lines.length, 1);
  assert.equal(r.lines[0].direction, 'out');
  assert.equal(r.skipped, 1);
  assert.deepEqual(r.errors, [{ row: 4, code: 'AMOUNT_INVALID' }, { row: 5, code: 'DATE_INVALID' }]);
});

test('a row with both credit and debit is refused', () => {
  const r = parseBankStatementCsv(utf8('Date,Debit,Credit\n05/12/2026,1.00,2.00\n'));
  assert.deepEqual(r.errors, [{ row: 2, code: 'AMOUNT_BOTH_SIDES' }]);
});

test('Windows-1256 and UTF-16LE files decode', () => {
  // "التاريخ" in cp1256 is C7 E1 CA C7 D1 ED CE; "دائن" is CF C7 C6 E4
  const header = [0xc7, 0xe1, 0xca, 0xc7, 0xd1, 0xed, 0xce, 0x2c, 0xcf, 0xc7, 0xc6, 0xe4, 0x2c, ...utf8('Debit\n05/12/2026,10.00,\n')];
  const r = parseBankStatementCsv(new Uint8Array(header));
  assert.deepEqual(r.errors, []);
  assert.equal(r.lines[0].amount, '10.00');
  const text = 'Date\tCredit\tDebit\n05/12/2026\t7.00\t\n';
  const u16 = new Uint8Array(2 + text.length * 2);
  u16[0] = 0xff; u16[1] = 0xfe;
  for (let i = 0; i < text.length; i += 1) { u16[2 + i * 2] = text.charCodeAt(i); }
  const r2 = parseBankStatementCsv(u16);
  assert.deepEqual(r2.errors, []);
  assert.equal(r2.lines[0].amount, '7.00');
});

test('file-level refusals', () => {
  assert.deepEqual(parseBankStatementCsv(new Uint8Array()).errors, [{ row: 0, code: 'FILE_EMPTY' }]);
  assert.deepEqual(parseBankStatementCsv(new Uint8Array(MAX_STATEMENT_BYTES + 1)).errors, [{ row: 0, code: 'FILE_TOO_LARGE' }]);
  assert.deepEqual(parseBankStatementCsv(utf8('a,b\n1,2\n')).errors, [{ row: 0, code: 'HEADER_NOT_FOUND' }]);
  assert.deepEqual(parseBankStatementCsv(utf8('Date,Amount\n')).errors, [{ row: 0, code: 'NO_TRANSACTIONS' }]);
});

test('prepareBankStatementImport builds the RPC payload and hashes the bytes', async () => {
  const bytes = utf8('Date,Credit,Debit,Balance\n05/12/2026,100.00,,100.00\n06/12/2026,,40.00,60.00\n');
  const out = await prepareBankStatementImport({ bytes, fileName: 'dec.csv', profileId: 'p1' });
  assert.equal(out.ok, true);
  assert.match(out.payload.fileSha256, /^[0-9a-f]{64}$/);
  assert.equal(out.payload.profileId, 'p1');
  assert.equal(out.payload.openingBalance, '0.00');
  assert.equal(out.payload.closingBalance, '60.00');
  assert.deepEqual(out.preview, { lineCount: 2, skipped: 0, totalIn: '100.00', totalOut: '40.00', openingBalance: '0.00', closingBalance: '60.00', balanceOrder: 'file' });
  const bad = await prepareBankStatementImport({ bytes: utf8('x\n') });
  assert.equal(bad.ok, false);
  assert.equal(bad.payload, null);
});

test('the default profile is the Al Rajhi alias set', () => {
  assert.equal(ALRAJHI_DEFAULT_PROFILE.bank, 'alrajhi');
  assert.ok(Object.isFrozen(ALRAJHI_DEFAULT_PROFILE.columns));
});
