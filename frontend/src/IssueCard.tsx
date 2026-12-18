import { t } from './i18n.ts';

/** One schedule finding (scheduleIssues in src/core/workspace.js and staff.js). */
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
        <strong>{t(issue.title)}</strong>
        <p>{issue.description}</p>
      </div>
      <span aria-hidden="true">↗</span>
    </a>
  );
}
