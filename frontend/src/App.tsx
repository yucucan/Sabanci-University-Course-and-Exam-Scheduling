import { useSyncExternalStore, type ComponentType } from 'react';
import SemestersPage from './semesters/SemestersPage.jsx';
import ScheduleReviewPage from './planning/ScheduleReviewPage.jsx';
import CapacityPage from './planning/CapacityPage.jsx';
import RoomComparisonPage from './planning/RoomComparisonPage.jsx';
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
import RecordPage from './records/RecordPage.jsx';
import GeneralPage from './general/GeneralPage.tsx';
import GuidePage from './pages/GuidePage.jsx';
import WelcomePage from './pages/WelcomePage.tsx';
import NotFoundPage from './pages/NotFoundPage.tsx';
import TimetablePage from './timetable/TimetablePage.jsx';
import { shell } from './core/react-shell.ts';

// Pages with one component whatever follows the first part of the route.
const PAGES: Record<string, ComponentType> = {
  dashboard: OverviewPage,
  general: GeneralPage,
  semesters: SemestersPage,
  timetable: TimetablePage,
  issues: ChecksPage,
  help: GuidePage,
  rules: RulesPage,
  exams: ExamsPage,
  'exam-allocation': ExamAllocationPage,
  feedback: FeedbackPage,
  login: WelcomePage,
};

// The page for a route such as "instructors/schedule/a@b.c", and a key that changes whenever a
// different page (or record) is shown, so the page starts afresh.
export function pageFor(route: string): [ComponentType, string] {
  const [page = 'dashboard', action] = (route || 'dashboard').split('/');
  const edit = action === 'edit' && ['instructors', 'classrooms', 'courses'].includes(page);
  if (edit) return [RecordPage, route];
  if (PAGES[page]) return [PAGES[page], page];
  if (page === 'planning') {
    if (action === 'counterfactual') return [CapacityPage, route];
    if (action === 'session') return [RoomComparisonPage, route];
    return [ScheduleReviewPage, page];
  }
  if (page === 'occupancy') return action === 'room' ? [RoomTimetablePage, route] : [OccupancyPage, page];
  if (page === 'classrooms') return [ClassroomFinderPage, page];
  if (page === 'courses') return [CoursesPage, page];
  if (page === 'instructors') {
    if (action === 'schedule') return [StaffSchedulePage, route];
    if (action === 'occupancy') return [StaffHeatmapPage, 'instructors/occupancy'];
    return [StaffFinderPage, page];
  }
  return [NotFoundPage, 'not-found'];
}

// src/core/react-shell.ts: the route, and a new view after every render() of the workspace.
const subscribe = (notify: () => void) => shell.subscribe(notify);
const read = () => shell.view();

// Everything in #main. Each page reads the workspace models through useModel; drawing the app again after
// each render() also draws the pages that read nothing (a language change on the Guide, for one).
export default function App() {
  const { route } = useSyncExternalStore(subscribe, read);
  const [Page, key] = pageFor(route);
  return <Page key={key} />;
}
