import type { ReactNode } from 'react';
import { t, tText } from './i18n.ts';

// Page parts shared by the React pages.
export function PageHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="page-heading">
      <div>
        <h1>{tText(title)}</h1>
        <p>{tText(description)}</p>
      </div>
    </div>
  );
}

export function Stat({ label, value, note }: { label: ReactNode; value: ReactNode; note?: ReactNode }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}
