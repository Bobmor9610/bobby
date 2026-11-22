import { readZamilExportRows } from './zamilExportCsv';

const header = 'SO ID,WO ID,Customer,Phone,Status,chat message\n';

it('reads work orders across quoted line breaks and strips customer columns', () => {
  const text = `﻿${header}1,100,"Name, Inc",0500000000,Completed,"* a - b: one.\n\n* c - d: ""two""."\r\n2,101,B,0500000001,Scheduled,\n`;
  expect(readZamilExportRows(text)).toEqual([{ wo: '100', status: 'Completed' }, { wo: '101', status: 'Scheduled' }]);
});

it('refuses a file that is not a Zamil export', () => {
  expect(() => readZamilExportRows('a,b\n1,2\n')).toThrow('ZAMIL_EXPORT_COLUMNS_MISSING');
  expect(() => readZamilExportRows(header)).toThrow('ZAMIL_EXPORT_EMPTY');
  expect(() => readZamilExportRows(`${header}1,100,"unterminated`)).toThrow('ZAMIL_EXPORT_UNREADABLE');
});
