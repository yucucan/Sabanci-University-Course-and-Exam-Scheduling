'use strict';
// The Rules page (#rules) is drawn by React (frontend/src/rules). Its models are in planning.js
// (constraintGroupModel, blockPolicyModel, relationshipTableModel) and so are its changes
// (moveConstraint, setConstraintImportance, setBlockPolicy, setCourseStaffPolicies,
// toggleRelationshipStrength); the card order is proposalSort.rules. The relationship tables' search
// and column order are the page's own state. This bridge hands React a view
// of them and the page's actions, as window.DefterdarRules. Add, Edit and Delete use the
// workspace's record dialogs (the [data-action] handler in app.js).
(() => {
  const channel = reactChannel();
  let cached = null;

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
    jump: (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
  };

  const renderBeforeBridge = render;
  render = function () {
    renderBeforeBridge();
    emit();
  };
})();
