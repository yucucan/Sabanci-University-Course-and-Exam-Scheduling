import { t } from './i18n.js';

// One schedule finding (scheduleIssues in workspace.js), linking to its course.
export default function IssueCard({ issue }) {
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
