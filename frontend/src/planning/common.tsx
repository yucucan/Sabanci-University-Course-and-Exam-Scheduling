import { planning } from './store.ts';

export { useCommit, useField } from '../fields.ts';
export { PageHeading, Stat } from '../ui.tsx';
import { t } from '../i18n.ts';

// Links between the three Schedule & Repair pages.
const PAGES = [
  ['planning', 'common.scheduleReview'],
  ['planning/counterfactual', 'guide.capacityComparison'],
  ['planning/session', 'planning.roomComparison'],
] as const;
export function PlanningNav({ active }: { active: string }) {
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

/** How far a reviewed schedule moves the current one (the disruption of buildScheduleReview). */
export interface DisruptionCounts {
  unchangedCount: number;
  roomOnlyCount: number;
  sameDayTimeCount: number;
  dayChangeCount: number;
  newlyPlacedCount: number;
  displacedCount: number;
  affectedInstructors: string[];
  affectedDepartments: string[];
}

const TIERS: [string, string, (d: DisruptionCounts) => number][] = [
  ['', 'All moved', (d) => d.roomOnlyCount + d.sameDayTimeCount + d.dayChangeCount + d.newlyPlacedCount + d.displacedCount],
  ['Room only', 'Room only', (d) => d.roomOnlyCount],
  ['Same-day shift', 'Same-day shift', (d) => d.sameDayTimeCount],
  ['Day change', 'Day change', (d) => d.dayChangeCount],
  ['Newly placed', 'Newly placed', (d) => d.newlyPlacedCount],
];

export function Disruption({ d, filter, interactive }: { d: DisruptionCounts; filter?: string; interactive?: boolean }) {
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

