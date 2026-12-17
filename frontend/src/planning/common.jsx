import { useCallback, useLayoutEffect, useRef } from 'react';
import { planning } from './store.js';
import { t } from '../i18n.js';

// Links between the three Schedule & Repair pages.
const PAGES = [
  ['planning', 'Schedule review'],
  ['planning/counterfactual', 'Capacity comparison'],
  ['planning/session', 'Room comparison'],
];
export function PlanningNav({ active }) {
  return (
    <div className="view-switch" role="navigation" aria-label="Schedule planning">
      {PAGES.map(([route, name]) => (
        <a key={route} href={'#' + route} {...(route === active ? { className: 'selected', 'aria-current': 'page' } : {})}>
          {t(name)}
        </a>
      ))}
    </div>
  );
}

export function PageHeading({ title, description }) {
  return (
    <div className="page-heading">
      <div>
        <h1>{t(title)}</h1>
        <p>{t(description)}</p>
      </div>
    </div>
  );
}

export function Stat({ label, value, note }) {
  return (
    <div className="stat">
      <span>{label}</span>
      <strong>{value}</strong>
      <small>{note}</small>
    </div>
  );
}

// A native "change" listener: the value is committed when the field is left, Enter is pressed or a
// choice is made (as on the classic pages), not on every keystroke. The handler gets the element.
export function useCommit(handler) {
  const latest = useRef(handler);
  latest.current = handler;
  const cleanup = useRef(null);
  return useCallback((element) => {
    cleanup.current?.();
    cleanup.current = null;
    if (!element) return;
    const listener = () => latest.current(element);
    element.addEventListener('change', listener);
    cleanup.current = () => element.removeEventListener('change', listener);
  }, []);
}

// An uncontrolled field that shows the bridge's value whenever the bridge publishes a new view (so a
// rejected entry is put back and focus stays where it is), and commits through a native "change"
// listener (see useCommit). Local re-renders, such as a slider's live readout, leave it alone.
export function useField(view, value, handler) {
  const element = useRef(null);
  const commit = useCommit(handler);
  useLayoutEffect(() => {
    if (element.current && element.current.value !== String(value ?? '')) element.current.value = String(value ?? '');
  }, [view, value]);
  return useCallback(
    (el) => {
      element.current = el;
      commit(el);
    },
    [commit],
  );
}

const TIERS = [
  ['', 'All moved', (d) => d.roomOnlyCount + d.sameDayTimeCount + d.dayChangeCount + d.newlyPlacedCount + d.displacedCount],
  ['Room only', 'Room only', (d) => d.roomOnlyCount],
  ['Same-day shift', 'Same-day shift', (d) => d.sameDayTimeCount],
  ['Day change', 'Day change', (d) => d.dayChangeCount],
  ['Newly placed', 'Newly placed', (d) => d.newlyPlacedCount],
];

export function Disruption({ d, filter, interactive }) {
  return (
    <div className="disruption-scorecard" id="disruption-scorecard">
      <p>
        <strong>Minimal-perturbation disruption scorecard:</strong> <strong>{d.unchangedCount}</strong> unchanged ·{' '}
        <strong>{d.roomOnlyCount}</strong> room-only · <strong>{d.sameDayTimeCount}</strong> same-day shift ·{' '}
        <strong>{d.dayChangeCount}</strong> day change · <strong>{d.newlyPlacedCount}</strong> newly placed
        {d.displacedCount ? (
          <>
            {' '}
            · <strong>{d.displacedCount}</strong> displaced
          </>
        ) : null}{' '}
        · <strong>{d.affectedInstructors.length}</strong> instructor(s) &amp; <strong>{d.affectedDepartments.length}</strong>{' '}
        dept(s) affected.
      </p>
      {interactive && (
        <div className="actions">
          {TIERS.map(([value, label, count]) => (
            <button
              key={value}
              type="button"
              className={filter === value ? 'primary' : ''}
              aria-pressed={filter === value}
              onClick={() => planning().filter(value)}
            >
              {label} ({count(d)})
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

