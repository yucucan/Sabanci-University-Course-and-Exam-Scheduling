'use strict';
// Room occupancy (#occupancy), classroom timetables (#occupancy/room/CODE) and the classroom finder
// (#classrooms) are drawn by React (frontend/src/occupancy). The models stay in occupancy.js
// (occupancyModel, slotInspectorModel, roomTimetableModel, classroomFinderModel) and the calendar
// in proposal.js (calendarModel); this bridge hands React a view of them, as
// window.DefterdarOccupancy. The filters, orders, inspected block and weekends are the pages' own
// (src/occupancy/view.js): each view is worked out for the `view` the page passes.
(() => {
  const channel = reactChannel();
  let cachedHeatmap = null,
    cachedRoom = null,
    cachedFinder = null,
    roomCode = '';

  function emit() {
    cachedHeatmap = cachedRoom = cachedFinder = null;
    channel.notify();
  }

  const SORTS = [
    ['code', 'Room code: A–Z'],
    ['name', 'Room name: A–Z'],
    ['capacity-desc', 'Capacity: highest first'],
    ['capacity', 'Capacity: lowest first'],
  ];

  // Campus, building, minimum seats and classroom types: the scope both pages filter rooms by.
  function scope(view) {
    return {
      campus: view.campus,
      building: view.building,
      minSeats: view.minSeats,
      campuses: data.campuses.map((c) => c.name),
      buildings: data.buildings.filter((b) => !view.campus || b.campus === view.campus).map((b) => b.name),
      types: data.classroomTypes.map((type) => ({ value: type.name, label: roomTitle(type.name), checked: view.types.includes(type.name) })),
      active: view.types.length + [view.campus, view.building].filter(Boolean).length + Number(view.minSeats > 0),
    };
  }
  const sorts = () => SORTS.map(([value, label]) => ({ value, label }));
  // The finder's filters in use, its time window included.
  const active = (view) =>
    scope(view).active + [view.status, view.query, view.day].filter(Boolean).length + Number(view.start !== '08:40' || view.end !== '19:30');
  // Viewers of a shared semester see the finder without Add, Edit and Delete.
  function readOnly() {
    const shared = window.DefterdarShared?.snapshot?.();
    return Boolean(shared?.term && shared.role === 'viewer');
  }

  // `view` carries the finder's order as `sort`.
  function finder(view) {
    if (cachedFinder?.for === view) return cachedFinder;
    const model = classroomFinderModel(view);
    cachedFinder = {
      ...model,
      for: view,
      rows: model.rows.map(({ room, ...row }) => row),
      days: days.map((label, i) => ({ value: dayCodes()[i], label })),
      sort: view.sort,
      sorts: sorts(),
      scope: scope(view),
      active: active(view),
      readOnly: readOnly(),
    };
    return cachedFinder;
  }

  // `view` carries the heatmap's order as `sort`.
  function heatmap(view) {
    if (cachedHeatmap?.for === view) return cachedHeatmap;
    cachedHeatmap = { ...occupancyModel(view), for: view, sort: view.sort, sorts: sorts(), scope: scope(view) };
    return cachedHeatmap;
  }

  function room(weekends) {
    if (cachedRoom?.code === roomCode && cachedRoom.weekends === weekends) return cachedRoom;
    const model = roomTimetableModel(roomCode);
    if (!model) return (cachedRoom = { code: roomCode, weekends, missing: true });
    const { room: r, sessions } = model;
    const calendar = calendarModel(sessions, { entity: r, weekends });
    const card = (s) => ({ ...sessionCardModel(s, { hideClassroom: true, roomCapacity: r.capacity }), selected: false });
    cachedRoom = {
      code: r.code,
      index: model.index,
      title: model.title,
      subtitle: model.subtitle,
      capacity: r.capacity,
      previous: model.previous,
      next: model.next,
      utilization: model.utilization,
      bookedHours: model.bookedHours,
      seatFill: model.seatFill,
      weekends,
      choices: data.classrooms.map((x) => ({
        value: x.code,
        label: x.name && x.name !== x.code ? `${x.code} · ${x.name}` : `${x.code} (${x.capacity} seats · ${x.building})`,
      })),
      calendar: {
        ...calendar,
        days: calendar.days.map((d) => ({ ...d, events: d.events.map(({ session, ...place }) => ({ ...place, card: card(session) })) })),
      },
      sessions: sessions.map((s) => ({
        key: sessionKey(s),
        name: s.name,
        courseIndex: s.courseIndex,
        when: `${s.day} · ${s.start}–${s.end}`,
        instructor: s.instructor,
        demand: s.demand,
        fill: percentage(s.demand, r.capacity),
      })),
    };
    return cachedRoom;
  }

  window.DefterdarOccupancy = {
    subscribe: channel.subscribe,
    heatmap,
    room,
    finder,
    // A day and a valid time window, which the heatmap can show.
    validSlot: (view) => windowValid(view.start, view.end) && dayCodes().includes(view.day),
    editInStudio(code) {
      window.DefterdarTimetable.open('classroom', code);
    },
    print: () => window.print(),
  };

  const renderBeforeBridge = render;
  render = function () {
    // #occupancy/room/CODE: the classroom whose timetable is open.
    const [page, action, code] = currentRoute().split('/');
    if (page === 'occupancy' && action === 'room') {
      try {
        roomCode = decodeURIComponent(code || '');
      } catch {
        roomCode = '';
      }
    }
    renderBeforeBridge();
    emit();
  };
})();
