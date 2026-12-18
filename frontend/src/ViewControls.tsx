import { useState, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import { useField } from './fields.ts';
import { t } from './i18n.ts';

// The Filters and Sort bar of list pages: the filters stay folded away until asked for, and the
// count says how many are narrowing the list. Same structure and ids as the classic pages.
interface Props {
  /** The page's view: the Sort list shows `sort` again whenever it changes. */
  view: unknown;
  /** How many filters narrow the list (0 for none). */
  active?: number;
  onClear?: () => void;
  sorts?: { value: string; label: string }[];
  sort?: string;
  onSort?: (sort: string) => void;
  /** The filter fields; without them there is no Filters button. */
  children?: ReactNode;
}

export default function ViewControls({ view, active, onClear, sorts, sort, onSort, children }: Props) {
  const [open, setOpen] = useState({ filters: false, sort: false });
  // Drawn at once, like the page actions, so the panel is open as soon as the click returns.
  const toggle = (which: 'filters' | 'sort') => flushSync(() => setOpen((now) => ({ ...now, [which]: !now[which] })));
  const sortField = useField<HTMLSelectElement>(view, sort, (el) => onSort?.(el.value));
  return (
    <section className="view-controls">
      <div className="view-control-buttons">
        {children && (
          <button type="button" data-toggle-controls="filters" aria-expanded={open.filters} aria-controls="view-filter-panel" onClick={() => toggle('filters')}>
            ☷ {t('Filters')}
            {active ? ` · ${active} ${t('active')}` : ''}
          </button>
        )}
        {sorts && (
          <button type="button" data-toggle-controls="sort" aria-expanded={open.sort} aria-controls="view-sort-panel" onClick={() => toggle('sort')}>
            ↕ {t('Sort')}
          </button>
        )}
        {active ? (
          <button type="button" className="text-link" data-clear-view onClick={onClear}>
            {t('Clear filters')}
          </button>
        ) : (
          children && <span className="muted">{t('Showing all records. Open filters to narrow the view.')}</span>
        )}
      </div>
      {children && (
        <div id="view-filter-panel" hidden={!open.filters}>
          {children}
        </div>
      )}
      {sorts && (
        <div id="view-sort-panel" className="sort-panel" hidden={!open.sort}>
          <label>
            {t('Sort by')}
            <select id="view-sort" ref={sortField}>
              {sorts.map((o) => (
                <option key={o.value} value={o.value}>
                  {t(o.label)}
                </option>
              ))}
            </select>
          </label>
          <small>{t('Sorting changes the view; your saved records keep their order.')}</small>
        </div>
      )}
    </section>
  );
}
