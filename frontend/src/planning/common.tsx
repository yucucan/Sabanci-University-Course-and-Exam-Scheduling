import { planning } from './store.ts';

export { useCommit, useField } from '../fields.ts';
export { PageHeading, Stat } from '../ui.tsx';
import { num, t, type MessageKey } from '../i18n.ts';

// Links between the three Schedule & Repair pages.
const PAGES = [
  ['planning', 'common.scheduleReview'],
  ['planning/counterfactual', 'guide.capacityComparison'],
  ['planning/session', 'planning.roomComparison'],
] as const;
export function PlanningNav({ active }: { active: string }) {
  return (
    <div className="view-switch" role="navigation" aria-label={t('planning.schedulePlanning')}>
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

const TIERS: [string, MessageKey, (d: DisruptionCounts) => number][] = [
  ['', 'planning.tierAllMoved', (d) => d.roomOnlyCount + d.sameDayTimeCount + d.dayChangeCount + d.newlyPlacedCount + d.displacedCount],
  ['Room only', 'planning.tierRoomOnly', (d) => d.roomOnlyCount],
  ['Same-day shift', 'planning.tierSameDay', (d) => d.sameDayTimeCount],
  ['Day change', 'planning.tierDayChange', (d) => d.dayChangeCount],
  ['Newly placed', 'planning.tierNewlyPlaced', (d) => d.newlyPlacedCount],
];

export function Disruption({ d, filter, interactive }: { d: DisruptionCounts; filter?: string; interactive?: boolean }) {
  return (
    <div className="disruption-scorecard" id="disruption-scorecard">
      <p>
        <strong>{t('planning.disruptionScorecard')}</strong>{' '}
        {t('planning.disruptionCounts', {
          unchanged: num(d.unchangedCount),
          room: num(d.roomOnlyCount),
          sameDay: num(d.sameDayTimeCount),
          day: num(d.dayChangeCount),
          placed: num(d.newlyPlacedCount),
        })}
        {d.displacedCount ? ' · ' + t('planning.displacedCount', { n: num(d.displacedCount) }) : ''}
        {' · '}
        {t('planning.affectedPeople', { instructors: d.affectedInstructors.length, departments: d.affectedDepartments.length })}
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
              {t(label)} ({count(d)})
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

