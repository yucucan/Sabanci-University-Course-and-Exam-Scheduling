'use strict';
// The Rules page (#rules) is drawn by React (frontend/src/rules). Its models are in planning.js
// (constraintGroupModel, blockPolicyModel, relationshipTableModel) and so are its changes
// (moveConstraint, setConstraintImportance, setBlockPolicy, setCourseStaffPolicies,
// toggleRelationshipStrength); the card order is proposalSort.rules. This bridge hands React a view
// of them and the page's actions, as window.DefterdarRules. Add, Edit and Delete use the
// workspace's record dialogs (the [data-action] handler in app.js).
(() => {
  const channel = reactChannel();
  let cached = null;
  // Each relationship table's search and column order; kept while the page is open.
  const tables = { standardRules: { query: '', sort: '' }, orderRules: { query: '', sort: '' } };

  function emit() {
    cached = null;
    channel.notify();
  }

  function view() {
    if (cached) return cached;
    const sort = proposalSort.rules || 'default';
    const shared = window.DefterdarShared?.snapshot?.();
    cached = {
      sort,
      sorts: sortOptions('rules').map(([value, label]) => ({ value, label })),
      hard: constraintGroupModel('hardConstraints', sort),
      soft: constraintGroupModel('softConstraints', sort),
      ...blockPolicyModel(),
      relationships: Object.entries(tables).map(([key, t]) => ({ ...relationshipTableModel(key, t.query, t.sort), query: t.query, sort: t.sort })),
      readOnly: Boolean(shared?.term && shared.role === 'viewer'),
    };
    return cached;
  }

  const focus = (selector) => document.querySelector(selector)?.focus();

  window.DefterdarRules = {
    subscribe: channel.subscribe,
    view,
    setSort(value) {
      proposalSort.rules = value;
      emit();
    },
    // "Constraint type": the constraint moves to the other group; its select keeps the focus.
    setType(key, index, type) {
      const target = type === 'Hard' ? 'hardConstraints' : 'softConstraints';
      if (key === target) return;
      const moved = moveConstraint(key, index);
      if (moved < 0) emit(); // refused: show the current type again
      else focus(`[data-constraint-type="${target}"][data-index="${moved}"]`);
    },
    setImportance(index, value) {
      if (!setConstraintImportance(index, value)) emit();
      else focus(`[data-rule-importance="${index}"]`);
    },
    setBlockPolicy(position, value) {
      const block = view().blocks[position];
      if (block && block.policy !== value) setBlockPolicy(block, value);
    },
    setStaffPolicies: (index, mode) => setCourseStaffPolicies(index, mode),
    toggleStrength: (key, index) => toggleRelationshipStrength(key, index),
    tableQuery(key, value) {
      tables[key].query = value;
      emit();
    },
    // A column heading: ascending first, then descending.
    sortTable(key, column) {
      tables[key].sort = tables[key].sort === column ? column + '-desc' : column;
      emit();
    },
    jump: (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  };

  rulesPage = function () {
    showReactPage('rules', 'rules-root', heading('Scheduling rules', 'Record mandatory restrictions and weighted preferences.'));
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    emit();
  };
})();
