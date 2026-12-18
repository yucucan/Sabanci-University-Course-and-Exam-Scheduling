import type { ReactNode } from 'react';
import { t, type MessageKey } from '../i18n.ts';
import { PageHeading } from '../ui.tsx';

// The Guide (#help): where to start, and one card per part of the workspace.
/** The page it opens, its title, subtitle and text, and anything more. */
type Guide = [href: string, title: MessageKey, subtitle: MessageKey, text: MessageKey, more?: ReactNode];

const GUIDES: Guide[] = [
  ['planning', 'common.scheduleReview', 'guide.reviewPlacementsBeforeApplyingChanges', 'guide.selectAPlanningStageAnd'],
  ['planning/counterfactual', 'guide.capacityComparison', 'guide.measureBookedAndAvailableCapacity', 'guide.compareSavedBeforeAndAfter'],
  ['general', 'guide.generalSpreadsheet1', 'guide.configureUniversityInventoryTravelTimes', 'guide.defineCampusesBuildingsClassroomTypes'],
  [
    'courses',
    'guide.coursesSpreadsheet2',
    'guide.collectThe18SabancFaculty',
    'guide.browseCatalogueEntriesEditThe',
    <p key="on-off">
      <strong>{t('guide.chooseCoursesForThisSemester')}</strong>{' '}
      {t('guide.eachCourseHasAnOn')}
    </p>,
  ],
  ['instructors', 'common.teachingStaff', 'guide.manageHardUnavailabilitySoftPreferred', 'guide.filterInstructorsTasAndLas'],
  ['classrooms', 'app.classrooms', 'guide.inspectCapacitiesAttributesAndTurnaround', 'guide.filterRoomsByCapacityBuilding'],
  ['timetable', 'nav.timetable', 'guide.visualizeTheComplete0840', 'guide.seeEveryTeachingBlockIncluding'],
  ['exams', 'exams.exams2', 'guide.allocateTimesAndRoomsFor', 'guide.enterExamDurationsStudentCounts'],
  ['occupancy', 'common.roomOccupancy', 'guide.exploreCampusHeatmapsAndSlot', 'guide.inspectTheShareOfRooms'],
  ['issues', 'common.scheduleChecks', 'guide.auditOverflowsTravelViolationsAnd', 'guide.automaticallyVerifyClassroomCapacityOverflows'],
];

export default function GuidePage() {
  return (
    <div>
      <PageHeading title='common.defterdarGuide' description='guide.manageSchedulingDataReviewPlacements' />
      <section className="guide-intro panel">
        <div className="panel-content">
          <h2>{t('guide.startWithYourSchedulingData')}</h2>
          <p>{t('guide.importInventoryAndIntakeCsvs')}</p>
          <div className="guide-start">
            <a className="button primary" href="#planning">
              {t('common.scheduleReview')}
            </a>
            {/* Opened by the workspace [data-open-spreadsheets] handler (src/core/proposal.ts). */}
            <button type="button" className="button" data-open-spreadsheets="">
              {t('guide.openSpreadsheets')}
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
                {t('guide.openSection', { section: t(title).toLowerCase() })}
              </a>
            </div>
          </section>
        ))}
      </div>
    </div>
  );
}
