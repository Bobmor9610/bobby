import React, { useMemo, useState } from 'react';

const isBlank = (value) => value === null || value === undefined || value === '' || (typeof value === 'number' && Number.isNaN(value));

function toComparable(value) {
  if (value instanceof Date) return value.getTime();
  return value;
}

// Blanks are handled by the caller; numbers compare numerically, text with localeCompare.
function compareValues(a, b, locale) {
  const left = toComparable(a);
  const right = toComparable(b);
  if (typeof left === 'number' && typeof right === 'number') return left - right;
  return String(left).localeCompare(String(right), locale);
}

export function sortRows(rows, column, direction, lang = 'ar') {
  if (!column) return rows;
  const locale = lang === 'en' ? 'en' : 'ar';
  const read = (row) => (typeof column.sortValue === 'function' ? column.sortValue(row) : row[column.key]);
  const sign = direction === 'desc' ? -1 : 1;
  return rows
    .map((row, index) => ({ row, index, value: read(row) }))
    .sort((x, y) => {
      const xb = isBlank(x.value);
      const yb = isBlank(y.value);
      // Blank values always sort last, in either direction; ties keep the original order (stable).
      if (xb || yb) return xb === yb ? x.index - y.index : (xb ? 1 : -1);
      const result = compareValues(x.value, y.value, locale) * sign;
      return result || x.index - y.index;
    })
    .map((entry) => entry.row);
}

export default function DataTable({ caption, columns = [], rows = [], rowKey = (row, index) => row.id ?? index, lang = 'ar' }) {
  const [sort, setSort] = useState(null);
  const sortColumn = sort ? columns.find((column) => column.key === sort.key && column.sortable) : null;
  const sortedRows = useMemo(
    () => (sortColumn ? sortRows(rows, sortColumn, sort.direction, lang) : rows),
    [rows, sortColumn, sort, lang],
  );
  const toggle = (column) => setSort((current) => (
    current?.key === column.key ? { key: column.key, direction: current.direction === 'asc' ? 'desc' : 'asc' } : { key: column.key, direction: 'asc' }
  ));
  const ariaSort = (column) => (sortColumn && sortColumn.key === column.key ? (sort.direction === 'asc' ? 'ascending' : 'descending') : undefined);
  return (
    <div className="r-table-wrap">
      <table className="r-table">
        <caption>{caption}</caption>
        <thead>
          <tr>
            {columns.map((column) => {
              const dir = ariaSort(column);
              return (
                <th key={column.key} scope="col" className={column.numeric ? 'is-numeric' : ''} aria-sort={column.sortable ? (dir || 'none') : undefined}>
                  {column.sortable ? (
                    <button
                      type="button"
                      className="r-sort"
                      onClick={() => toggle(column)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(column); }
                      }}
                      onKeyUp={(event) => { if (event.key === ' ') event.preventDefault(); }}
                    >
                      {column.label}
                      <span className="r-sort__arrow" aria-hidden="true">{dir === 'ascending' ? '▲' : dir === 'descending' ? '▼' : '↕'}</span>
                    </button>
                  ) : column.label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map((row, index) => (
            <tr key={rowKey(row, index)}>
              {columns.map((column) => (
                <td key={column.key} data-label={column.label} className={column.numeric ? 'is-numeric' : ''}>
                  {column.render ? column.render(row) : row[column.key]}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
