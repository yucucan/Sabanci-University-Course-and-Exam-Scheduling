import { useSyncExternalStore, type ComponentType } from 'react';
import SemestersPage from './semesters/SemestersPage.tsx';
import ScheduleReviewPage from './planning/ScheduleReviewPage.tsx';
import CapacityPage from './planning/CapacityPage.tsx';
import RoomComparisonPage from './planning/RoomComparisonPage.tsx';
import OccupancyPage from './occupancy/OccupancyPage.tsx';
import RoomTimetablePage from './occupancy/RoomTimetablePage.tsx';
import ClassroomFinderPage from './occupancy/ClassroomFinderPage.tsx';
import StaffFinderPage from './staff/StaffFinderPage.tsx';
import StaffHeatmapPage from './staff/StaffHeatmapPage.tsx';
import StaffSchedulePage from './staff/StaffSchedulePage.tsx';
import CoursesPage from './courses/CoursesPage.tsx';
import RulesPage from './rules/RulesPage.tsx';
import ChecksPage from './checks/ChecksPage.tsx';
import ExamsPage from './exams/ExamsPage.tsx';
import ExamAllocationPage from './exams/ExamAllocationPage.tsx';
import OverviewPage from './overview/OverviewPage.tsx';
import FeedbackPage from './feedback/FeedbackPage.tsx';
import RecordPage from './records/RecordPage.tsx';
import GeneralPage from './general/GeneralPage.tsx';
import GuidePage from './pages/GuidePage.tsx';
import WelcomePage from './pages/WelcomePage.tsx';
import NotFoundPage from './pages/NotFoundPage.tsx';
import TimetablePage from './timetable/TimetablePage.tsx';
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
