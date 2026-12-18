// A plain table of records: one column per key found in any row.
import type { Records } from './types.ts';

export default function Rows({ items }: { items: Records | undefined }) {
  if (!items?.length) return <p>No records.</p>;
  const cols = [...new Set(items.flatMap((item) => Object.keys(item)))];
  return (
    <div className="table-wrap">
      <table>
        <thead>
          <tr>
            {cols.map((k) => (
              <th key={k}>{k}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {items.map((item, i) => (
            <tr key={i}>
              {cols.map((k) => (
                <td key={k}>{cell(item[k])}</td>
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

export const measures = (pairs: [string, unknown][]) => pairs.map(([measure, value]) => ({ measure, value: value ?? '' }));
