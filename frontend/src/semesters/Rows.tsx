// A plain table of records: one column per key found in any row.
import type { Records } from './types.ts';
import { t } from '../i18n.ts';
import { tLabel, tServer } from '../serverText.ts';

// Columns of a report that hold records' own names, which stay as they are.
const NAMES = new Set(['name', 'section', 'course', 'exam', 'room', 'surnameRange']);

/** `report`: the rows are a solver's own, in English, and are shown in the current language. */
export default function Rows({ items, report = false }: { items: Records | undefined; report?: boolean }) {
  if (!items?.length) return <p>{t('semesters.noRecords')}</p>;
  const cols = [...new Set(items.flatMap((item) => Object.keys(item)))];
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {cols.map((k) => (
              <th key={k}>{report ? tLabel(k) : k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) => (
            <tr key={i}>
              {cols.map((k) => (
                <td key={k}>{report && !NAMES.has(k) ? tServer(cell(item[k])) : cell(item[k])}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function cell(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

export const measures = (pairs: [string, unknown][]) =>
  pairs.map(([measure, value]) => ({ [t('semesters.colMeasure')]: measure, [t('semesters.colValue')]: value ?? '' }));
