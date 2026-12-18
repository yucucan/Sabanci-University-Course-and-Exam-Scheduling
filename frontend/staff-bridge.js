'use strict';
// The teaching-staff pages are drawn by React (frontend/src/staff): the finder (#instructors), weekly
// staff availability (#instructors/occupancy) and a person's schedule (#instructors/schedule/EMAIL).
// The models stay in staff.js (staffInScope, staffFinderModel, staffHeatmapModel,
// staffScheduleModel) and the calendar in proposal.js (calendarModel); this bridge hands React a
// view of them, as window.DefterdarStaff. The filters, order, inspected block and weekends are the
// pages' own (src/staff/view.js): each view is worked out for the `view` the page passes.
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
  function scope(view) {
    return {
      faculty: view.faculty,
      department: view.department,
      faculties: data.faculties.map((f) => f.name),
      departments: data.departments.filter((d) => !view.faculty || d.faculty === view.faculty).map((d) => ({ value: d.abbreviation, label: d.name })),
      roles: staffRoles.map((role) => ({ value: role, checked: view.roles.includes(role) })),
      active: view.roles.length + [view.faculty, view.department].filter(Boolean).length,
    };
  }
  const common = (view) => ({
    sort: view.sort,
    sorts: SORTS.map(([value, label]) => ({ value, label })),
    scope: scope(view),
    readOnly: (() => {
      const shared = window.DefterdarShared?.snapshot?.();
      return Boolean(shared?.term && shared.role === 'viewer');
    })(),
  });
  // The finder's filters in use, its time window included.
  const active = (view) =>
    scope(view).active + [view.day, view.status, view.query].filter(Boolean).length + Number(view.start !== '08:40' || view.end !== '19:30');
  // Everything but the search box: the rows stay while the user types, so search only filters them.
  const baseKey = ({ query, ...rest }) => JSON.stringify(rest);

  function finder(view) {
    if (cachedFinder?.for === view) return cachedFinder;
    if (cachedFinderBase?.key !== baseKey(view)) cachedFinderBase = { key: baseKey(view), model: staffFinderBase(view) };
    cachedFinder = {
      ...staffFinderModel(view, cachedFinderBase.model),
      ...common(view),
      for: view,
      days: days.map((label, i) => ({ value: dayCodes()[i], label })),
      active: active(view),
    };
    return cachedFinder;
  }

  function heatmap(view) {
    if (cachedHeatmap?.for === view) return cachedHeatmap;
    cachedHeatmap = { ...staffHeatmapModel(view), ...common(view), for: view };
    return cachedHeatmap;
  }

  function schedule(weekends) {
    if (cachedSchedule?.email === scheduleEmail && cachedSchedule.weekends === weekends) return cachedSchedule;
    const model = staffScheduleModel(scheduleEmail);
    if (!model) return (cachedSchedule = { email: scheduleEmail, weekends, missing: true });
    const { person, sessions } = model;
    const calendar = calendarModel(sessions, { entity: person, weekends });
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
      weekends,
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
    // A single day and a valid time window, which the weekly view can highlight.
    validSlot: (view) => windowValid(view.start, view.end) && dayCodes().includes(view.day),
    editInStudio(email) {
      const person = data.instructors.find((p) => p.email === email);
      if (person) window.DefterdarTimetable.open('instructor', staffName(person));
    },
    print: () => window.print(),
  };

  const renderBeforeBridge = render;
  render = function () {
    // #instructors/schedule/EMAIL: the person whose schedule is open.
    const [page, action, email] = currentRoute().split('/');
    if (page === 'instructors' && action === 'schedule') {
      try {
        scheduleEmail = decodeURIComponent(email || '');
      } catch {
        scheduleEmail = '';
      }
    }
    renderBeforeBridge();
    emit();
  };
})();
