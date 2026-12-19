import { english, t, type MessageKey } from './i18n.ts';

// A finding's title as the checks write it (in English, which the checks also match on), shown in the
// current language. Titles that carry a name ("Rule violation: X") keep the name.
const TITLES: Record<string, MessageKey> = {
  'Classroom overlap': 'checks.titleClassroomOverlap',
  'Classroom turnaround gap violation': 'checks.titleTurnaroundGap',
  'Distribution total': 'checks.titleDistributionTotal',
  'Instructor overlap': 'checks.titleInstructorOverlap',
  'Linked lecture overlap': 'checks.titleLinkedLectureOverlap',
  'Meeting outside configured teaching hours': 'checks.titleOutsideHours',
  'Meeting outside teaching block format': 'checks.titleOutsideBlockFormat',
  'Missing classroom': 'checks.titleMissingClassroom',
  'Missing instructor': 'checks.titleMissingInstructor',
  'Room capacity overflow': 'checks.titleRoomOverflow',
  'Student cohort clash (same department & term)': 'checks.titleCohortClash',
  'Technical room requirement mismatch': 'checks.titleTechnicalMismatch',
  'Under-utilized large classroom (wasted capacity)': 'checks.titleUnderUtilized',
  'Unplaced session (awaiting time block)': 'checks.titleUnplacedSession',
  'Unreachable consecutive buildings (travel time)': 'checks.titleUnreachableBuildings',
  'Classroom unavailable': 'checks.titleClassroomUnavailable',
  'Instructor unavailable': 'checks.titleInstructorUnavailable',
  'Assistant unavailable': 'checks.titleAssistantUnavailable',
  'Teaching staff overlap': 'checks.titleStaffOverlap',
  'Daily teaching limit exceeded': 'checks.titleDailyLimit',
};
const NAMED: [RegExp, MessageKey][] = [
  [/^Academic block cohort infeasibility: (.*)$/, 'checks.titleBlockInfeasible'],
  [/^Academic block violation: (.*)$/, 'checks.titleBlockViolation'],
  [/^Sequence rule violation: (.*)$/, 'checks.titleSequenceViolation'],
  [/^Rule violation: (.*)$/, 'checks.titleRuleViolation'],
];
const TIERS: Record<string, MessageKey> = {
  'Tier 1': 'planning.tier1Impossible',
  'Tier 2': 'planning.tier2Blocked',
  'Tier 3': 'planning.tier3Open',
};

/** A why-not-placed tier label ("Tier 2 · Blocked while …", as the engine words it) in the current language. */
export function tierTitle(label: string): string {
  const key = TIERS[label.split('·')[0].trim()];
  return key && english(key) === label ? t(key) : label;
}

export function issueTitle(title: string): string {
  if (TITLES[title]) return t(TITLES[title]);
  for (const [pattern, key] of NAMED) {
    const match = pattern.exec(title);
    if (match) return t(key, { id: match[1] });
  }
  const invalid = /^Invalid (.*) assignment$/.exec(title);
  return invalid ? t('checks.titleInvalidAssignment', { role: invalid[1] }) : title;
}

/** One schedule finding (scheduleIssues in src/core/workspace.ts and staff.ts). */
export interface Issue {
  severity: 'error' | 'warning';
  title: string;
  description: string;
  courseIndex: number;
  category?: string;
}

// One schedule finding, linking to its course.
export default function IssueCard({ issue }: { issue: Issue }) {
  return (
    <a className={'issue-card ' + issue.severity} href={'#courses/edit/' + issue.courseIndex}>
      <span className="issue-symbol" aria-hidden="true">
        {issue.severity === 'error' ? '!' : 'i'}
      </span>
      <div>
        <strong>{issueTitle(issue.title)}</strong>
        <p>{issue.description}</p>
      </div>
      <span aria-hidden="true">↗</span>
    </a>
  );
}
