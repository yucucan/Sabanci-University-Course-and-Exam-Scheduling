import { t } from './i18n.js';

// The weekly heatmap of Room occupancy and staff availability: one row per teaching block, one
// column per day. Cells without a configured block show a dash; renderCell draws the others.
export function HeatmapTable({ caption, days, rows, renderCell }) {
  return (
    <div className="occupancy-scroll">
      <table className="heatmap">
        <caption className="sr-only">{t(caption)}</caption>
        <thead>
          <tr>
            <th scope="col">{t('Time')}</th>
            {days.map((day) => (
              <th scope="col" key={day}>
                {t(day)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.start + row.end}>
              <th scope="row">
                {row.start}
                <small>{row.end}</small>
              </th>
              {row.cells.map((c) =>
                c.none ? (
                  <td key={c.day} aria-label={t('No teaching block')}>
                    —
                  </td>
                ) : (
                  <td key={c.day}>{renderCell(c)}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function HeatLegend({ less, more, note }) {
  return (
    <div className="heat-legend">
      <span>{t(less)}</span>
      {[0, 1, 2, 3, 4].map((level) => (
        <i key={level} className={'heat-' + level} />
      ))}
      <span>{t(more)}</span>
      {note && <span>{t(note)}</span>}
    </div>
  );
}
