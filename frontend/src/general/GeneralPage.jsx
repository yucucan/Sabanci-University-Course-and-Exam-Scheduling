import { t } from '../i18n.js';
import RecordTable from '../RecordTable.jsx';
import { PageHeading } from '../ui.jsx';
import { general, useGeneral } from './store.js';

// General (#general): the university's campuses, buildings, faculties, departments, room and course
// types, the teaching time structure, and the minimum travel times. Model: generalModel
// (workspace.js).
export default function GeneralPage() {
  const [v, ref] = useGeneral((g) => g.view());
  return (
    <div ref={ref}>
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
        <ListPanel v={v} table={table} open={i === 0} key={table.key} />
      ))}
      <details className="panel">
        <summary>{t('Minimum Travel Time')}</summary>
        <div className="panel-content">
          {v.travel.map((table) => (
            <ListPanel v={v} table={table} open key={table.key} />
          ))}
        </div>
      </details>
    </div>
  );
}

function ListPanel({ v, table, open }) {
  const g = general();
  return (
    <details className="panel" open={open}>
      <summary>{t(table.title)}</summary>
      <div className="panel-content">
        <RecordTable view={v} table={table} readOnly={v.readOnly} onQuery={(value) => g.setQuery(table.key, value)} onSort={(column) => g.sortColumn(table.key, column)} />
      </div>
    </details>
  );
}
