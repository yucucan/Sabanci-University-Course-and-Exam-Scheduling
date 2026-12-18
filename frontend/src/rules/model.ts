import { render } from '../core/app.ts';
import { blockPolicyModel, moveConstraint, setBlockPolicy, setConstraintImportance, setCourseStaffPolicies, toggleRelationshipStrength } from '../core/planning.js';

const focus = (selector: string) => document.querySelector<HTMLElement>(selector)?.focus();

export type ConstraintKey = 'hardConstraints' | 'softConstraints';

// The Rules page's changes (planning.js). Each change saves and calls render(); a refused change
// calls render() too, so its field shows the saved value again.
export const rules = {
  // "Constraint type": the constraint moves to the other group; its select keeps the focus.
  setType(key: ConstraintKey, index: number, type: string) {
    const target = type === 'Hard' ? 'hardConstraints' : 'softConstraints';
    if (key === target) return;
    const moved = moveConstraint(key, index);
    if (moved < 0) render();
    else focus(`[data-constraint-type="${target}"][data-index="${moved}"]`);
  },
  setImportance(index: number, value: string) {
    if (!setConstraintImportance(index, value)) render();
    else focus(`[data-rule-importance="${index}"]`);
  },
  setBlockPolicy(position: number, value: string) {
    const block = blockPolicyModel().blocks[position];
    if (block && block.policy !== value) setBlockPolicy(block, value);
  },
  setStaffPolicies: (index: number, mode: 'labs-coordinator' | 'lecs-team' | 'reset') => setCourseStaffPolicies(index, mode),
  toggleStrength: (key: 'standardRules' | 'orderRules', index: number) => toggleRelationshipStrength(key, index),
  jump: (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }),
};
