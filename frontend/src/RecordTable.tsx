import type { ReactNode } from 'react';
import type { RecordKey } from '../../shared/workspace';
import { useField } from './fields.ts';
import { t } from './i18n.ts';

/** One row: its index in the table, the text of each column and, for linked cells, their href. */
export interface RecordTableRow {
  index: number;
  cells: string[];
  links: string[] | null;
}

/** A table as recordTableModel (src/core/workspace.js) gives it, with the list's search and order. */
export interface RecordTableView<R extends RecordTableRow = RecordTableRow> {
  key: RecordKey;
  parent?: number;
  title: string;
  columns: { key: string; label: string }[];
  total: number;
  rows: R[];
  query: string;
  sort: string;
}

interface Props<R extends RecordTableRow> {
  /** The page's view: the search box shows the table's query again when it changes. */
  view: unknown;
  table: RecordTableView<R>;
  onQuery: (query: string) => void;
  onSort: (column: string) => void;
  readOnly: boolean;
  extra?: { label: string; render: (row: R) => ReactNode }[];
  actions?: (row: R) => ReactNode;
  tools?: ReactNode;
  empty?: string;
  addLabel?: string;
}

// A list of records (recordTableModel in src/core/workspace.js): search, column sorting, and Add, Edit and
// Delete through the workspace's record dialogs (the [data-action] handler in src/core/app.ts). Same classes
// as the classic tables. `extra` adds columns before Actions ({label, render(row)}), `actions(row)`
// adds buttons before Edit, and `tools` goes after the Add button. A table of a course's sections,
// labs or distributions carries `parent` (the course), which the dialogs need; a cell with a link
// (`row.links`) is drawn as one.
export default function RecordTable<R extends RecordTableRow>({ view, table, onQuery, onSort, readOnly, extra = [], actions, tools, empty, addLabel }: Props<R>) {
  const search = useField<HTMLInputElement>(view, table.query, (el) => onQuery(el.value), 'input');
  const order = (key: string): 'ascending' | 'descending' | 'none' => (table.sort === key ? 'ascending' : table.sort === key + '-desc' ? 'descending' : 'none');
  return (
    <div className="data-table" data-key={table.key}>
      <div className="toolbar">
        <input className="search" type="search" aria-label={`${t('Search')} ${t(table.title)}`} placeholder={`${t('Search')} ${t(table.title).toLowerCase()}…`} ref={search} />
        <button type="button" className="primary" data-action="add" data-key={table.key} data-parent={table.parent} disabled={readOnly}>
          {addLabel ? t(addLabel) : `+ ${t('Add')} ${t(table.title)}`}
        </button>
        {tools}
      </div>
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              {table.columns.map((col) => (
                <th scope="col" aria-sort={order(col.key)} key={col.key}>
                  <button type="button" className="sort-button" data-sort={col.key} onClick={() => onSort(col.key)}>
                    {t(col.label)} <span aria-hidden="true">{({ ascending: '↑', descending: '↓', none: '↕' } as const)[order(col.key)]}</span>
                  </button>
                </th>
              ))}
              {extra.map((col) => (
                <th scope="col" key={col.label}>
                  {t(col.label)}
                </th>
              ))}
              <th>{t('Actions')}</th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row) => (
              <tr data-row-index={row.index} key={row.index}>
                {row.cells.map((cell, i) => (
                  <td key={table.columns[i].key}>
                    {row.links?.[i] ? (
                      <a className="text-link" href={row.links[i]}>
                        {cell}
                      </a>
                    ) : (
                      cell
                    )}
                  </td>
                ))}
                {extra.map((col) => (
                  <td key={col.label}>{col.render(row)}</td>
                ))}
                <td>
                  <div className="actions">
                    {actions?.(row)}
                    <button type="button" data-action="edit" data-key={table.key} data-index={row.index} data-parent={table.parent} disabled={readOnly}>
                      {t('Edit')}
                    </button>
                    <button type="button" className="danger" data-action="delete" data-key={table.key} data-index={row.index} data-parent={table.parent} disabled={readOnly}>
                      {t('Delete')}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {!table.rows.length && <p className="empty">{t(table.total ? 'No records match this search.' : empty || 'No records yet. Add the first one above.')}</p>}
      </div>
      <small className="row-count">
        {table.rows.length === table.total ? `${table.total} ${t('records')}` : `${table.rows.length} ${t('of')} ${table.total} ${t('records')}`}
      </small>
    </div>
  );
}
