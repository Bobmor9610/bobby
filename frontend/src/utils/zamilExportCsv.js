// RFC 4180: the chat column holds quoted line breaks, so splitting on newlines would misread rows.
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const char = text[i];
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (char === '"') quoted = false;
      else field += char;
    } else if (char === '"') quoted = true;
    else if (char === ',') { row.push(field); field = ''; }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); field = '';
      if (row.some((value) => value !== '')) rows.push(row);
      row = [];
    } else field += char;
  }
  if (quoted) throw new Error('ZAMIL_EXPORT_UNREADABLE');
  row.push(field);
  if (row.some((value) => value !== '')) rows.push(row);
  return rows;
}

// Reads only the work order and status columns, so customer data stays in the browser.
export function readZamilExportRows(text = '') {
  const [header, ...records] = parseCsv(String(text).replace(/^﻿/, ''));
  const columns = (header || []).map((name) => name.trim());
  const woIndex = columns.indexOf('WO ID');
  const statusIndex = columns.indexOf('Status');
  if (woIndex < 0 || statusIndex < 0) throw new Error('ZAMIL_EXPORT_COLUMNS_MISSING');
  const rows = records
    .map((record) => ({ wo: String(record[woIndex] || '').trim(), status: String(record[statusIndex] || '').trim() }))
    .filter((row) => row.wo);
  if (!rows.length) throw new Error('ZAMIL_EXPORT_EMPTY');
  return rows;
}
