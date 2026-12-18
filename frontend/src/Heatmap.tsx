import type { ReactNode } from 'react';
import { t, tDay, type MessageKey } from './i18n.ts';

/** One day of a block; `none` where the day has no teaching block. */
export interface HeatCell {
  day: string;
  none?: boolean;
}
/** The cells renderCell draws: those with a block. */
export type DrawnCell<C extends HeatCell> = Exclude<C, { none: true }>;
export interface HeatRow<C extends HeatCell> {
  start: string;
  end: string;
  cells: C[];
}

// The weekly heatmap of Room occupancy and staff availability: one row per teaching block, one
// column per day. Cells without a configured block show a dash; renderCell draws the others.
export function HeatmapTable<C extends HeatCell>({ caption, days, rows, renderCell }: { caption: MessageKey; days: string[]; rows: HeatRow<C>[]; renderCell: (cell: DrawnCell<C>) => ReactNode }) {
  return (
    <div className="occupancy-scroll">
      <table className="heatmap">
        <caption className="sr-only">{t(caption)}</caption>
        <thead>
          <tr>
            <th scope="col">{t('common.time')}</th>
            {days.map((day) => (
              <th scope="col" key={day}>
                {tDay(day)}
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
                  <td key={c.day} aria-label={t('common.noTeachingBlock')}>
                    —
                  </td>
                ) : (
                  <td key={c.day}>{renderCell(c as DrawnCell<C>)}</td>
                ),
              )}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function HeatLegend({ less, more, note }: { less: MessageKey; more: MessageKey; note?: MessageKey }) {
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
