import { t } from '../i18n.ts';
import RecordTable, { type RecordTableView } from '../RecordTable.tsx';
import { PageHeading } from '../ui.tsx';
import { useMemo } from 'react';
import { sharedViewer, useModel, useTables } from '../hooks.ts';
import { generalModel } from '../core/workspace.js';

// General (#general): the university's campuses, buildings, faculties, departments, room and course
// types, the teaching time structure, and the minimum travel times. Model: generalModel
// (workspace.js). Each list keeps its search and column order while the page is open.
export default function GeneralPage() {
  const [tables, setQuery, sortColumn] = useTables();
  const model = useModel(() => generalModel(tables), [tables]);
  const readOnly = sharedViewer();
  const v = useMemo(() => ({ ...model, readOnly }), [model, readOnly]);
  const list = { v, readOnly, setQuery, sortColumn };
  return (
    <div>
      <PageHeading title="General" description="Configure the university, teaching spaces, and academic timetable." />
      <div className="notice">
        <strong>{t('Planning foundations.')}</strong>{' '}
        {t('Teaching blocks run for 50 minutes, from :40 to :30. A meeting can span up to three consecutive blocks. Saturday and Sunday support substitute classes. Confirm term-specific windows, event blocks, and registration dates before scheduling classes.')}
      </div>
      <div className="stats">
        {v.stats.map((s) => (
          <a className="stat" href={'#' + s.href} key={s.key}>
            {t(s.label)}
            <strong>{s.count}</strong>
          </a>
        ))}
      </div>
      {v.tables.map((table, i) => (
        <ListPanel {...list} table={table} open={i === 0} key={table.key} />
      ))}
      <details className="panel">
        <summary>{t('Minimum Travel Time')}</summary>
        <div className="panel-content">
          {v.travel.map((table) => (
            <ListPanel {...list} table={table} open key={table.key} />
          ))}
        </div>
      </details>
    </div>
  );
}

interface ListProps {
  v: unknown;
  readOnly: boolean;
  table: RecordTableView;
  open: boolean;
  setQuery: (key: string, query: string) => void;
  sortColumn: (key: string, column: string) => void;
}

function ListPanel({ v, readOnly, table, open, setQuery, sortColumn }: ListProps) {
  return (
    <details className="panel" open={open}>
      <summary>{t(table.title)}</summary>
      <div className="panel-content">
        <RecordTable view={v} table={table} readOnly={readOnly} onQuery={(value) => setQuery(table.key, value)} onSort={(column) => sortColumn(table.key, column)} />
      </div>
    </details>
  );
}
