// React entry point. The classic scripts in index.html still draw some pages; React draws the
// pages listed here. Classic code mounts them through window.DefterdarReact.mount (showReactPage in
// react-bridge.js; shared.js for Shared semesters).
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SemestersPage from './semesters/SemestersPage.jsx';
import ScheduleReviewPage from './planning/ScheduleReviewPage.jsx';
import OccupancyPage from './occupancy/OccupancyPage.jsx';
import RoomTimetablePage from './occupancy/RoomTimetablePage.jsx';
import ClassroomFinderPage from './occupancy/ClassroomFinderPage.jsx';
import StaffFinderPage from './staff/StaffFinderPage.jsx';
import StaffHeatmapPage from './staff/StaffHeatmapPage.jsx';
import StaffSchedulePage from './staff/StaffSchedulePage.jsx';
import CoursesPage from './courses/CoursesPage.jsx';
import RulesPage from './rules/RulesPage.jsx';
import ChecksPage from './checks/ChecksPage.jsx';
import ExamsPage from './exams/ExamsPage.jsx';
import ExamAllocationPage from './exams/ExamAllocationPage.jsx';
import OverviewPage from './overview/OverviewPage.jsx';
import FeedbackPage from './feedback/FeedbackPage.jsx';
import RecordDialog from './records/RecordDialog.jsx';
import RecordPage from './records/RecordPage.jsx';
import GeneralPage from './general/GeneralPage.jsx';
import GuidePage from './pages/GuidePage.jsx';
import WelcomePage from './pages/WelcomePage.jsx';
import NotFoundPage from './pages/NotFoundPage.jsx';
import TimetablePage from './timetable/TimetablePage.jsx';
import CapacityPage from './planning/CapacityPage.jsx';
import RoomComparisonPage from './planning/RoomComparisonPage.jsx';
import './semesters/semesters.css';
import './planning/planning.css';
import './occupancy/occupancy.css';

const pages = {
  dashboard: OverviewPage,
  general: GeneralPage,
  record: RecordPage,
  'record-dialog': RecordDialog,
  feedback: FeedbackPage,
  help: GuidePage,
  login: WelcomePage,
  'not-found': NotFoundPage,
  semesters: SemestersPage,
  planning: ScheduleReviewPage,
  'planning/counterfactual': CapacityPage,
  'planning/session': RoomComparisonPage,
  timetable: TimetablePage,
  occupancy: OccupancyPage,
  'occupancy/room': RoomTimetablePage,
  classrooms: ClassroomFinderPage,
  courses: CoursesPage,
  rules: RulesPage,
  issues: ChecksPage,
  exams: ExamsPage,
  'exam-allocation': ExamAllocationPage,
  instructors: StaffFinderPage,
  'instructors/occupancy': StaffHeatmapPage,
  'instructors/schedule': StaffSchedulePage,
};

function show(element, Component) {
  const root = createRoot(element);
  // Drawn at once: classic code reads or focuses the page right after it asks for it.
  flushSync(() => root.render(<Component />));
  return root;
}

window.DefterdarReact = {
  mount(name, element) {
    show(element, pages[name]);
  },
  flush(update) {
    flushSync(update);
  },
};

// This bundle loads after the classic scripts: draw the current page again now that React is here.
window.dispatchEvent(new Event('defterdar-react-ready'));
