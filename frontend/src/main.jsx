// React entry point. The classic scripts in index.html still draw most pages; React draws the
// pages and panels listed here. Classic code mounts them through window.DefterdarReact:
// shared.js (Shared semesters) and planning-bridge.js (Schedule review, fit-all panel).
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
import SemestersPage from './semesters/SemestersPage.jsx';
import ScheduleReviewPage from './planning/ScheduleReviewPage.jsx';
import FitDiagnostics from './planning/FitDiagnostics.jsx';
import OccupancyPage from './occupancy/OccupancyPage.jsx';
import RoomTimetablePage from './occupancy/RoomTimetablePage.jsx';
import ClassroomFinderPage from './occupancy/ClassroomFinderPage.jsx';
import StaffFinderPage from './staff/StaffFinderPage.jsx';
import StaffHeatmapPage from './staff/StaffHeatmapPage.jsx';
import StaffSchedulePage from './staff/StaffSchedulePage.jsx';
import CoursesPage from './courses/CoursesPage.jsx';
import RulesPage from './rules/RulesPage.jsx';
import TimetablePage from './timetable/TimetablePage.jsx';
import CapacityPage from './planning/CapacityPage.jsx';
import RoomComparisonPage from './planning/RoomComparisonPage.jsx';
import './semesters/semesters.css';
import './planning/planning.css';
import './occupancy/occupancy.css';

const pages = {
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
  instructors: StaffFinderPage,
  'instructors/occupancy': StaffHeatmapPage,
  'instructors/schedule': StaffSchedulePage,
};
const islands = { 'fit-diagnostics': FitDiagnostics };

function show(element, Component, props = {}) {
  const root = createRoot(element);
  // Drawn at once: classic code reads or focuses the page right after it asks for it.
  flushSync(() => root.render(<Component {...props} />));
  return root;
}

window.DefterdarReact = {
  mount(name, element) {
    show(element, pages[name]);
  },
  mountIsland(name, element, props) {
    const root = show(element, islands[name], props);
    return () => root.unmount();
  },
  flush(update) {
    flushSync(update);
  },
};

// This bundle loads after the classic scripts: draw the current page again now that React is here.
window.dispatchEvent(new Event('defterdar-react-ready'));
