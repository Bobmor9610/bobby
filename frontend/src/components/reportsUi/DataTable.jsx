import React from 'react';

export default function DataTable({ caption, columns = [], rows = [], rowKey = (row, index) => row.id ?? index }) {
  return (
    <div className="r-table-wrap">
      <table className="r-table">
        <caption>{caption}</caption>
        <thead><tr>{columns.map((column) => <th key={column.key} scope="col" className={column.numeric ? 'is-numeric' : ''}>{column.label}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, index) => (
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
