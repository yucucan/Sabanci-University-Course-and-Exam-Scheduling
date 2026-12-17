'use strict';
// The Courses list (#courses) is drawn by React (frontend/src/courses). Its model is courseListModel
// (proposal.js), with the filters in courseView and the order in proposalSort.courses; the intake
// register comes from intakeRegisterModel (planning.js). This bridge hands React a view of them and
// the page's actions, as window.DefterdarCourses. A course record (#courses/edit/N) is still classic.
// The On/Off switches and the Add, Edit and Delete buttons use the classic click handlers
// ([data-course-schedule] in proposal.js, [data-action] in app.js).
(() => {
  const channel = reactChannel();
  let cached = null;

  function emit() {
    cached = null;
    channel.notify();
  }

  const label = (value) => sortOptions('courses').find(([key]) => key === value)?.[1];

  function view() {
    if (cached) return cached;
    const model = courseListModel();
    const sorts = sortOptions('courses').map(([value, text]) => ({ value, label: text }));
    // A column heading can sort by any column; the Sort list then names that column too.
    if (!label(model.sort)) {
      const key = model.sort.replace('-desc', ''),
        column = model.columns.find((c) => c.key === key);
      sorts.push({ value: model.sort, label: `${column?.label || key}: ${model.sort.endsWith('-desc') ? 'descending' : 'ascending'}` });
    }
    const shared = window.DefterdarShared?.snapshot?.();
    cached = {
      ...model,
      sorts,
      active: activeFilters('courses'),
      readOnly: Boolean(shared?.term && shared.role === 'viewer'),
    };
    return cached;
  }

  window.DefterdarCourses = {
    subscribe: channel.subscribe,
    view,
    clearFilters() {
      resetViewFilters('courses');
      render();
    },
    // Search runs as you type; the other filters redraw the page.
    setQuery(value) {
      courseView.query = value;
      emit();
    },
    // Subject, open status, In schedule, and the capacity range. A capacity must be a nonnegative
    // whole number (or blank), and the minimum cannot exceed the maximum; a refused value is undone.
    setFilter(key, value) {
      if (['min', 'max'].includes(key) && value !== '' && !/^\d+$/.test(value.trim())) {
        notify('Enter a nonnegative whole capacity, or leave it blank.');
        emit();
        return;
      }
      const next = { ...courseView, [key]: value };
      if (next.min !== '' && next.max !== '' && Number(next.min) > Number(next.max)) {
        notify('Minimum capacity cannot exceed maximum capacity.');
        emit();
        return;
      }
      courseView[key] = value;
      render();
    },
    setSort(value) {
      proposalSort.courses = value;
      emit();
    },
    // A column heading: ascending first, then descending.
    sortColumn(key) {
      proposalSort.courses = (proposalSort.courses || 'code') === key ? key + '-desc' : key;
      emit();
    },
  };

  coursesPage = function () {
    showReactPage('courses', 'courses-root', heading('Courses', 'Explore the course catalogue and collect the inputs needed for a teaching plan.'));
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    emit();
  };
})();
