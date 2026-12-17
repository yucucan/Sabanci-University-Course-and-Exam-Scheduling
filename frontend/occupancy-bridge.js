'use strict';
// Room occupancy (#occupancy), classroom timetables (#occupancy/room/CODE) and the classroom finder
// (#classrooms) are drawn by React
// (frontend/src/occupancy). The models stay in occupancy.js (occupancyModel, slotInspectorModel,
// roomTimetableModel, classroomFinderModel) and the calendar in proposal.js (calendarModel); this bridge hands React a view
// of them and the page's actions, as window.DefterdarOccupancy.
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
  function scope() {
    return {
      campus: roomView.campus,
      building: roomView.building,
      minSeats: roomView.minSeats,
      campuses: data.campuses.map((c) => c.name),
      buildings: data.buildings.filter((b) => !roomView.campus || b.campus === roomView.campus).map((b) => b.name),
      types: data.classroomTypes.map((type) => ({ value: type.name, label: roomTitle(type.name), checked: roomView.types.includes(type.name) })),
      active: roomView.types.length + [roomView.campus, roomView.building].filter(Boolean).length + Number(roomView.minSeats > 0),
    };
  }
  const sorts = () => SORTS.map(([value, label]) => ({ value, label }));
  // Viewers of a shared semester see the finder without Add, Edit and Delete.
  function readOnly() {
    const shared = window.DefterdarShared?.snapshot?.();
    return Boolean(shared?.term && shared.role === 'viewer');
  }

  function finder() {
    if (cachedFinder) return cachedFinder;
    const model = classroomFinderModel();
    const sort = proposalSort.classrooms || 'code';
    cachedFinder = {
      ...model,
      rows: [...model.rows].sort((a, b) => compareRecords(a.room, b.room, sort)).map(({ room, ...row }) => row),
      days: days.map((label, i) => ({ value: dayCodes()[i], label })),
      sort,
      sorts: sorts(),
      scope: scope(),
      active: activeFilters('classrooms'),
      readOnly: readOnly(),
    };
    return cachedFinder;
  }

  function heatmap() {
    if (cachedHeatmap) return cachedHeatmap;
    const model = occupancyModel();
    const sort = proposalSort.occupancy || 'code';
    const record = (room) => data.classrooms.find((r) => r.code === room.code) || {};
    cachedHeatmap = {
      ...model,
      rooms: [...model.rooms].sort((a, b) => compareRecords(record(a), record(b), sort)),
      sort,
      sorts: sorts(),
      scope: scope(),
    };
    return cachedHeatmap;
  }

  function room() {
    if (cachedRoom?.code === roomCode) return cachedRoom;
    const model = roomTimetableModel(roomCode);
    if (!model) return (cachedRoom = { code: roomCode, missing: true });
    const { room: r, sessions } = model;
    const calendar = calendarModel(sessions, { entity: r, weekends: Boolean(roomView.weekends) });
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
      weekends: Boolean(roomView.weekends),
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
    // Campus, building, minimum seats and classroom types narrow the rooms in scope.
    setScope(field, value) {
      if (field === 'campus') Object.assign(roomView, { campus: value, building: '' });
      else if (field === 'minSeats') roomView.minSeats = Math.max(0, Number(value) || 0);
      else roomView[field] = value;
      render();
    },
    clearScope() {
      Object.assign(roomView, { types: [], campus: '', building: '', minSeats: 0, status: '', query: '' });
      render();
    },
    setSort(value) {
      proposalSort.occupancy = value;
      render();
    },
    // The finder's day, start, end and status; an invalid window shows a notice instead of rooms.
    setWindow(field, value) {
      roomView[field] = value;
      render();
    },
    // Search runs as you type, so it redraws only the finder, not the whole page.
    setQuery(value) {
      roomView.query = value;
      emit();
    },
    setFinderSort(value) {
      proposalSort.classrooms = value;
      render();
    },
    clearFinder() {
      resetViewFilters('classrooms');
      render();
    },
    showInHeatmap() {
      if (!windowValid(roomView.start, roomView.end) || !dayCodes().includes(roomView.day)) {
        notify('Choose a valid day and time first.');
        return;
      }
      if (['SATURDAY', 'SUNDAY'].includes(roomView.day)) roomView.weekends = true;
      roomView.selectedSlot = { day: roomView.day, start: roomView.start, end: roomView.end };
      location.hash = 'occupancy';
    },
    toggleWeekends() {
      roomView.weekends = !roomView.weekends;
      if (!roomView.weekends && ['SATURDAY', 'SUNDAY'].includes(roomView.selectedSlot?.day)) roomView.selectedSlot = null;
      render();
    },
    inspect(day, start, end) {
      roomView.selectedSlot = { day, start, end };
      render();
      document.querySelector('#slot-heading')?.focus();
    },
    // "Find rooms for this time": the classroom finder, set to the inspected block.
    findRooms() {
      const slot = roomView.selectedSlot;
      if (!slot) return;
      Object.assign(roomView, { day: slot.day, start: slot.start, end: slot.end });
      location.hash = 'classrooms';
    },
    setRoomWeekends(on) {
      roomView.weekends = on;
      render();
    },
    editInStudio(code) {
      window.DefterdarTimetable.open('classroom', code);
    },
    print: () => window.print(),
  };

  classroomFinder = function () {
    showReactPage('classrooms', 'classrooms-root', heading('Classrooms', 'Choose a day and time to see which rooms are occupied, free, or unavailable.'));
  };
  occupancyPage = function () {
    showReactPage('occupancy', 'occupancy-root', heading('Room occupancy', 'See how full each time slot is, then open a classroom’s weekly schedule.'));
  };
  roomTimetable = function (code) {
    roomCode = code;
    showReactPage('occupancy/room', 'room-timetable-root', heading(code || 'Classroom', 'Loading the classroom timetable…'));
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    emit();
  };
})();
