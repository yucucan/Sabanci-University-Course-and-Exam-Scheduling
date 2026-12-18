import type { ReactNode } from 'react';
import { t } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';

// The Guide (#help): where to start, and one card per part of the workspace.
/** The page it opens, its title, subtitle and text, and anything more. */
type Guide = [href: string, title: string, subtitle: string, text: string, more?: ReactNode];

const GUIDES: Guide[] = [
  ['planning', 'Schedule review', 'Review placements before applying changes', 'Select a planning stage and generate candidate placements. Compare each changed section, check remaining issues, and apply the reviewed schedule when ready.'],
  ['planning/counterfactual', 'Capacity comparison', 'Measure booked and available capacity', 'Compare saved before and after measurements, check free configured room hours by type, and estimate seat shortages at higher demand.'],
  ['general', 'General (Spreadsheet #1)', 'Configure university inventory & travel times', 'Define campuses, buildings, classroom types, the 08:40–19:30 time structure, room turnaround gaps, and inter-building travel times.'],
  [
    'courses',
    'Courses (Spreadsheet #2)',
    'Collect the 18 Sabancı faculty intake fields',
    'Browse catalogue entries, edit the 18 internal faculty intake columns (SU credit, Dist. of hours, Double coded course, Corequisites, Class reqs, Room request), and manage sections, labs, and term distributions.',
    <p key="on-off">
      <strong>{t('Choose courses for this semester:')}</strong>{' '}
      {t('each course has an On/Off switch. Off courses stay in the catalogue, but their sections and labs are excluded from timetables, occupancy, staff hours, checks, and room comparisons. Switch them back On to restore their saved assignments. Course details also offer this setting; select a value and Save changes. Filters can show On or Off courses.')}
    </p>,
  ],
  ['instructors', 'Teaching staff', 'Manage hard unavailability & soft preferred hours', 'Filter instructors, TAs, and LAs by department or time window. Open a staff record to toggle Available, Preferred, and Unavailable slots.'],
  ['classrooms', 'Classrooms', 'Inspect capacities, attributes, and turnaround gaps', 'Filter rooms by capacity, building, or required technical type (Lecture Hall, Classroom, Computer Laboratory, Science Lab).'],
  ['timetable', 'Weekly timetable', 'Visualize the complete 08:40–19:30 teaching week', 'See every teaching block, including gaps and side-by-side overlaps. Filter by course, instructor, or classroom.'],
  ['exams', 'Exams', 'Allocate times and rooms for midterms and finals', 'Enter exam durations, student counts, and allowed windows. Generate, review, and apply date-specific classroom and time assignments.'],
  ['occupancy', 'Room occupancy', 'Explore campus heatmaps and slot utilization', 'Inspect the share of rooms occupied in each 50-minute teaching block. Use Show weekends to include Saturday and Sunday.'],
  ['issues', 'Schedule checks', 'Audit overflows, travel violations, and cohort clashes', 'Automatically verify classroom capacity overflows, wasted large halls, inter-building travel times, room turnaround gaps, academic conflict blocks, and same-term student clashes.'],
];

export default function GuidePage() {
  return (
    <div>
      <PageHeading title="Defterdar guide" description="Manage scheduling data, review placements, and check capacity." />
      <section className="guide-intro panel">
        <div className="panel-content">
          <h2>{t('Start with your scheduling data')}</h2>
          <p>{t('Import inventory and intake CSVs, review the timetable, and generate placements for review. Use Filters to narrow a list and Undo to recover the previous workspace.')}</p>
          <div className="guide-start">
            <a className="button primary" href="#planning">
              {t('Schedule review')}
            </a>
            {/* Opened by the workspace [data-open-spreadsheets] handler (src/core/proposal.js). */}
            <button type="button" className="button" data-open-spreadsheets="">
              {t('Open spreadsheets')}
            </button>
          </div>
        </div>
      </section>
      <div className="guide-grid">
        {GUIDES.map(([href, title, subtitle, text, more], index) => (
          <section className="panel guide-function" key={href}>
            <div className="panel-content">
              <span className="guide-number">{String(index + 1).padStart(2, '0')}</span>
              <h2>{t(title)}</h2>
              <h3>{t(subtitle)}</h3>
              <p>{t(text)}</p>
              {more}
              <a className="text-link" href={'#' + href}>
                {t(`Open ${title.toLowerCase()} →`)}
              </a>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
