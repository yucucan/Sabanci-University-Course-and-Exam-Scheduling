'use strict';
// The teaching-staff pages are drawn by React (frontend/src/staff): the finder (#instructors), weekly
// staff availability (#instructors/occupancy) and a person's schedule (#instructors/schedule/EMAIL).
// The models stay in staff.js (staffFinderModel, staffHeatmapModel, staffScheduleModel), the sort
// order in proposal.js (staffInScope) and the calendar in proposal.js (calendarModel); this bridge
// hands React a view of them and the pages' actions, as window.DefterdarStaff.
(() => {
  const channel = reactChannel();
  let cachedFinder = null,
    cachedFinderBase = null,
    cachedHeatmap = null,
    cachedSchedule = null,
    scheduleEmail = '';

  function emit() {
    cachedFinder = cachedFinderBase = cachedHeatmap = cachedSchedule = null;
    channel.notify();
  }

  const SORTS = [
    ['name', 'Name: A–Z'],
    ['name-desc', 'Name: Z–A'],
    ['hours-desc', 'Teaching hours: highest first'],
    ['hours', 'Teaching hours: lowest first'],
  ];

  // Faculty, department and roles: the people both lists are drawn from (staffInScope).
  function scope() {
    return {
      faculty: staffView.faculty,
      department: staffView.department,
      faculties: data.faculties.map((f) => f.name),
      departments: data.departments.filter((d) => !staffView.faculty || d.faculty === staffView.faculty).map((d) => ({ value: d.abbreviation, label: d.name })),
      roles: staffRoles.map((role) => ({ value: role, checked: staffView.roles.includes(role) })),
      active: staffView.roles.length + [staffView.faculty, staffView.department].filter(Boolean).length,
    };
  }
  const common = () => ({
    sort: proposalSort.instructors || 'name',
    sorts: SORTS.map(([value, label]) => ({ value, label })),
    scope: scope(),
    readOnly: (() => {
      const shared = window.DefterdarShared?.snapshot?.();
      return Boolean(shared?.term && shared.role === 'viewer');
    })(),
  });

  function finder() {
    if (cachedFinder) return cachedFinder;
    cachedFinderBase ||= staffFinderBase();
    cachedFinder = { ...staffFinderModel(cachedFinderBase), ...common(), days: days.map((label, i) => ({ value: dayCodes()[i], label })), active: activeFilters('instructors') };
    return cachedFinder;
  }

  function heatmap() {
    if (cachedHeatmap) return cachedHeatmap;
    cachedHeatmap = { ...staffHeatmapModel(), ...common() };
    return cachedHeatmap;
  }

  function schedule() {
    if (cachedSchedule?.email === scheduleEmail) return cachedSchedule;
    const model = staffScheduleModel(scheduleEmail);
    if (!model) return (cachedSchedule = { email: scheduleEmail, missing: true });
    const { person, sessions } = model;
    const calendar = calendarModel(sessions, { entity: person, weekends: Boolean(staffView.weekends) });
    const card = (s) => ({ ...sessionCardModel(s, { hideInstructor: true }), selected: false, note: staffAssignment(person, s) });
    cachedSchedule = {
      email: person.email,
      index: model.index,
      name: staffName(person),
      subtitle: `${staffRole(person)} · ${person.department} · ${person.faculty}`,
      role: staffRole(person),
      assigned: model.assigned,
      scheduled: sessions.length,
      hours: model.hours,
      conflicts: model.conflicts,
      unscheduled: model.unscheduled,
      weekends: Boolean(staffView.weekends),
      choices: data.instructors.map((p) => ({ value: p.email, label: `${staffName(p)} · ${staffRole(p)}` })),
      calendar: {
        ...calendar,
        days: calendar.days.map((d) => ({ ...d, events: d.events.map(({ session, ...place }) => ({ ...place, card: card(session) })) })),
      },
    };
    return cachedSchedule;
  }

  window.DefterdarStaff = {
    subscribe: channel.subscribe,
    finder,
    heatmap,
    schedule,
    setScope(field, value) {
      if (field === 'faculty') Object.assign(staffView, { faculty: value, department: '' });
      else staffView[field] = value;
      render();
    },
    clearScope() {
      Object.assign(staffView, { roles: [], faculty: '', department: '', status: '', query: '' });
      render();
    },
    clearFinder() {
      resetViewFilters('instructors');
      render();
    },
    setSort(value) {
      proposalSort.instructors = value;
      render();
    },
    // The finder's day, start, end and status; an invalid window shows a notice instead of people.
    setWindow(field, value) {
      staffView[field] = value;
      render();
    },
    // Search runs as you type, so it redraws only the finder, not the whole page.
    setQuery(value) {
      staffView.query = value;
      cachedFinder = null; // keep cachedFinderBase: only the search filter changed
      channel.notify();
    },
    showInWeek() {
      const valid = windowValid(staffView.start, staffView.end) && dayCodes().includes(staffView.day);
      if (!valid) {
        notify('Select a single day to highlight a slot in the weekly view.');
        return;
      }
      staffView.slot = { day: staffView.day, start: staffView.start, end: staffView.end };
      location.hash = 'instructors/occupancy';
    },
    inspect(day, start, end) {
      staffView.slot = { day, start, end };
      render();
      document.querySelector('#staff-slot-heading')?.focus();
    },
    // "Find staff for this time": the finder, set to the inspected block.
    findStaff() {
      const slot = staffView.slot;
      if (!slot) return;
      Object.assign(staffView, { day: slot.day, start: slot.start, end: slot.end });
      location.hash = 'instructors';
    },
    setWeekends(on) {
      staffView.weekends = on;
      render();
    },
    editInStudio(email) {
      const person = data.instructors.find((p) => p.email === email);
      if (person) window.DefterdarTimetable.open('instructor', staffName(person));
    },
    print: () => window.print(),
  };

  staffFinder = function () {
    showReactPage('instructors', 'staff-root', heading('Teaching staff', 'Find instructors, teaching assistants, and learning assistants, or open their weekly schedules.'));
  };
  staffHeatmap = function () {
    showReactPage('instructors/occupancy', 'staff-heatmap-root', heading('Weekly staff availability', 'See how many people are teaching in each slot, then open an individual schedule.'));
  };
  staffSchedule = function (email) {
    scheduleEmail = email;
    showReactPage('instructors/schedule', 'staff-schedule-root', heading('Teaching staff', 'Loading the weekly teaching schedule…'));
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    emit();
  };
})();
