import type { ReactNode } from 'react';
import { t, type MessageKey } from './i18n.ts';

// Page parts shared by the React pages.
export function PageHeading({ title, description }: { title: MessageKey; description: MessageKey }) {
  return (
    <div className="page-heading">
      <div>
        <h1>{t(title)}</h1>
        <p>{t(description)}</p>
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
