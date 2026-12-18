import { classic } from '../classic.js';

const focus = (selector) => document.querySelector(selector)?.focus();

// The Rules page's changes (planning.js). Each change saves and calls render(); a refused change
// calls render() too, so its field shows the saved value again.
export const rules = {
  // "Constraint type": the constraint moves to the other group; its select keeps the focus.
  setType(key, index, type) {
    const target = type === 'Hard' ? 'hardConstraints' : 'softConstraints';
    if (key === target) return;
    const moved = classic.moveConstraint(key, index);
    if (moved < 0) classic.render();
    else focus(`[data-constraint-type="${target}"][data-index="${moved}"]`);
  },
  setImportance(index, value) {
    if (!classic.setConstraintImportance(index, value)) classic.render();
    else focus(`[data-rule-importance="${index}"]`);
  },
  setBlockPolicy(position, value) {
    const block = classic.blockPolicyModel().blocks[position];
    if (block && block.policy !== value) classic.setBlockPolicy(block, value);
  },
  setStaffPolicies: (index, mode) => classic.setCourseStaffPolicies(index, mode),
  toggleStrength: (key, index) => classic.toggleRelationshipStrength(key, index),
  jump: (id) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
};
