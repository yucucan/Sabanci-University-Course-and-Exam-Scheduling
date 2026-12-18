import { useField } from './fields.js';
import { t } from './i18n.js';

// A list of records (recordTableModel in workspace.js): search, column sorting, and Add, Edit and
// Delete through the workspace's record dialogs (the [data-action] handler in app.js). Same classes
// as the classic tables. `extra` adds columns before Actions ({label, render(row)}), `actions(row)`
// adds buttons before Edit, and `tools` goes after the Add button. A table of a course's sections,
// labs or distributions carries `parent` (the course), which the dialogs need; a cell with a link
// (`row.links`) is drawn as one.
export default function RecordTable({ view, table, onQuery, onSort, readOnly, extra = [], actions, tools, empty, addLabel }) {
  const search = useField(view, table.query, (el) => onQuery(el.value), 'input');
  const order = (key) => (table.sort === key ? 'ascending' : table.sort === key + '-desc' ? 'descending' : 'none');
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
                    {t(col.label)} <span aria-hidden="true">{{ ascending: '↑', descending: '↓' }[order(col.key)] || '↕'}</span>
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
