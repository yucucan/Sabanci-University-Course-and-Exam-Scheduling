import type { CSSProperties } from 'react';
import { num, t, tDay, type MessageKey } from '../i18n.ts';
import { issueDescription, issueTitle } from '../IssueCard.tsx';
import { HeatLegend, HeatmapTable } from '../Heatmap.tsx';
import { useModel } from '../hooks.ts';
import { rooms } from '../occupancy/view.ts';
import { downloadWorkspaceBackup, overviewModel, restoreLegacyWorkspace } from '../core/proposal.ts';

// The Overview (#dashboard): what the semester needs next and how far it has come, the findings by
// kind, the week's room load, a few figures, the planning cycle, and earlier workspaces kept in
// this browser. Model: overviewModel (proposal.ts).
type Overview = ReturnType<typeof overviewModel>;

/** The page that does the next step, and its button. */
const STEP: Record<Overview['next'], { href: string; button: MessageKey; text: MessageKey }> = {
  empty: { href: 'semesters', button: 'overview.openSemesters', text: 'overview.emptyText' },
  unplaced: { href: 'planning', button: 'overview.openScheduleRepair', text: 'overview.unplacedText' },
  conflicts: { href: 'issues', button: 'overview.seeConflicts', text: 'overview.conflictsText' },
  exams: { href: 'exam-allocation', button: 'overview.allocateExams', text: 'overview.examsText' },
  done: { href: 'timetable', button: 'overview.openWeeklyTimetable', text: 'overview.doneText' },
};
const KINDS_SHOWN = 5;
const EXAMPLES_SHOWN = 5;

export default function OverviewPage() {
  const v = useModel(() => overviewModel(), []);
  return (
    <div id="overview-root">
      <div className="page-heading">
        <h1>{t('overview.overview')}</h1>
      </div>
      <NextStep v={v} />
      <div className="dashboard-columns">
        <Findings v={v} />
        <RoomLoad load={v.load} />
      </div>
      <div className="stats">
        {v.stats.map((s) => (
          <a className="stat" href={'#' + s.href} key={s.label}>
            <span>{t(s.label)}</span>
            <strong>{s.value}</strong>
            <small>{s.note}</small>
            {s.pct !== undefined && (
              <div className="stat-progress">
                <i style={{ width: s.pct + '%' }} />
              </div>
            )}
          </a>
        ))}
      </div>
      <PlanningCycle stages={v.stages} />
      <EarlierWorkspaces v={v} />
    </div>
  );
}

function headline(v: Overview): string {
  if (v.next === 'unplaced') return v.unplaced === 1 ? t('overview.unplacedNextOne') : t('overview.unplacedNext', { n: num(v.unplaced) });
  if (v.next === 'conflicts') return v.hardErrors === 1 ? t('overview.conflictsNextOne') : t('overview.conflictsNext', { n: num(v.hardErrors) });
  if (v.next === 'exams') {
    const left = v.exams - v.allocatedExams;
    return left === 1 ? t('overview.examsNextOne') : t('overview.examsNext', { n: num(left) });
  }
  return t(v.next === 'empty' ? 'overview.emptyNext' : 'overview.doneNext');
}

function NextStep({ v }: { v: Overview }) {
  const step = STEP[v.next];
  return (
    <section className="welcome overview-next">
      <div>
        <h2>{headline(v)}</h2>
        <p>{t(step.text)}</p>
        <div className="welcome-actions">
          <a className="button primary" href={'#' + step.href}>
            {t(step.button)}
          </a>
          {v.next !== 'done' && (
            <a className="button welcome-secondary" href={v.next === 'empty' ? '#courses' : '#timetable'}>
              {t(v.next === 'empty' ? 'overview.openCourses' : 'overview.openWeeklyTimetable')}
            </a>
          )}
        </div>
      </div>
      <ul className="overview-progress" aria-label={t('overview.progress')}>
        <Progress label="overview.sessionsPlaced" href="timetable" done={v.scheduled} total={v.sessions} />
        <li>
          <a href="#issues">
            <span>{t('overview.hardConflictsRow')}</span>
            <strong className={v.hardErrors ? 'is-warn' : undefined}>{v.hardErrors ? num(v.hardErrors) : t('overview.none')}</strong>
          </a>
        </li>
        {v.exams > 0 && <Progress label="overview.examsPlaced" href="exams" done={v.allocatedExams} total={v.exams} />}
      </ul>
    </section>
  );
}

function Progress({ label, href, done, total }: { label: MessageKey; href: string; done: number; total: number }) {
  return (
    <li>
      <a href={'#' + href}>
        <span>{t(label)}</span>
        <strong>{t('overview.countOf', { n: num(done), total: num(total) })}</strong>
        <i style={{ '--done': total ? done / total : 0 } as CSSProperties} />
      </a>
    </li>
  );
}

// The first findings of a kind, and how many are left. Meetings of one section can give the same
// sentence, which is shown once.
function examples(issues: Overview['findings']['groups'][number]['issues']) {
  const texts = issues.map((issue) => issueDescription(issue));
  const shown = [...new Map(issues.map((issue, i) => [texts[i], issue.courseIndex]))].slice(0, EXAMPLES_SHOWN);
  return { shown, left: texts.filter((text) => !shown.some(([example]) => example === text)).length };
}

// The findings by kind; each opens to its first few, which link to their course.
function Findings({ v }: { v: Overview }) {
  const { groups, total } = v.findings;
  return (
    <section className="panel overview-findings">
      <div className="section-heading">
        <h2>{t('overview.findings')}</h2>
        {total > 0 && <a href="#issues">{t('overview.allFindings', { n: num(total) })}</a>}
      </div>
      {!total && <p className="empty">{t('overview.noFindings')}</p>}
      {groups.slice(0, KINDS_SHOWN).map((group, i) => {
        const { shown, left } = examples(group.issues);
        return (
          <details key={group.severity + group.title} className={group.severity} open={i === 0}>
            <summary>
              <span className="issue-symbol" aria-hidden="true">
                {group.severity === 'error' ? '!' : 'i'}
              </span>
              <strong>{issueTitle(group.title)}</strong>
              <span className="finding-count">{num(group.issues.length)}</span>
            </summary>
            <ul>
              {shown.map(([text, courseIndex]) => (
                <li key={text}>
                  <a href={'#courses/edit/' + courseIndex}>{text}</a>
                </li>
              ))}
              {left > 0 && (
                <li>
                  <a className="more" href="#issues">
                    {t('overview.moreOfThisKind', { n: num(left) })}
                  </a>
                </li>
              )}
            </ul>
          </details>
        );
      })}
      {groups.length > KINDS_SHOWN && (
        <p className="more-kinds">
          <a href="#issues">{t('overview.moreKinds', { n: num(groups.length - KINDS_SHOWN) })}</a>
        </p>
      )}
      {(v.unplaced > 0 || v.hardErrors > 0) && (
        <div className="overview-fit">
          <button type="button" data-open-fit-all>
            {t('overview.findWaysToFitAll')}
          </button>
        </div>
      )}
    </section>
  );
}

// Share of rooms in use in every teaching block of the week; a block opens in Room occupancy.
function RoomLoad({ load }: { load: Overview['load'] }) {
  return (
    <section className="panel overview-load">
      <div className="section-heading">
        <div>
          <h2>{t('overview.roomLoad')}</h2>
          <small>{t('overview.roomLoadNote')}</small>
        </div>
      </div>
      {load.rows.length ? (
        <>
          <HeatmapTable
            caption="occupancy.roomOccupancyByDayAnd"
            days={load.days.map((day) => day.slice(0, 3))}
            rows={load.rows}
            renderCell={(c) => {
              const label = t('overview.blockLoad', { day: tDay(c.day), time: `${c.start}–${c.end}`, occupied: num(c.occupied), total: num(c.occupied + c.free + c.blocked), percent: c.percent });
              return (
                <button type="button" className={`heat-cell heat-${c.level}`} title={label} aria-label={label} onClick={() => rooms.openBlock(c.day, c.start, c.end)}>
                  {c.percent}%
                </button>
              );
            }}
          />
          <HeatLegend less="occupancy.lessOccupied" more="occupancy.moreOccupied" />
        </>
      ) : (
        <p className="empty">{t('overview.noBlocks')}</p>
      )}
    </section>
  );
}

function PlanningCycle({ stages }: { stages: Overview['stages'] }) {
  return (
    <details className="panel planning-workflow">
      <summary>{t('overview.fromCourseIntakeToPublication')}</summary>
      <div className="panel-content">
        <p className="muted">{t('overview.planForRoughly34')}</p>
        <ol className="planning-stages">
          {stages.map((stage) => (
            <li key={stage.title}>
              <h3>{t(stage.title)}</h3>
              <small>{t(stage.owner)}</small>
              <p>{t(stage.text)}</p>
            </li>
          ))}
        </ol>
      </div>
    </details>
  );
}

// Workspaces an earlier version of this page kept in this browser.
function EarlierWorkspaces({ v }: { v: Overview }) {
  return (
    <>
      {v.legacyWorkspace && (
        <div className="notice">
          <strong>{t('overview.anEarlierWorkspaceIsAvailable')}</strong>{' '}
          <button type="button" id="restore-earlier-demo" onClick={() => restoreLegacyWorkspace()}>
            {t('overview.restoreTheEarlierWorkspace')}
          </button>
        </div>
      )}
      {v.backups.map((b) => (
        <div className="notice" key={b.suffix}>
          <strong>{t(b.title)}</strong> {t('overview.theEarlierWorkspaceIsKept')}{' '}
          <button type="button" id={b.id} onClick={() => downloadWorkspaceBackup(b.suffix)}>
            {t(b.button)}
          </button>
        </div>
      ))}
    </>
  );
}
