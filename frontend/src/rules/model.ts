import { render } from '../core/app.ts';
import { blockPolicyModel, clashWeightsModel, moveConstraint, prefillClashWeights, removeClashWeight, setBlockPolicy, setBlockWeight, setClashWeight, setConstraintImportance, setCourseStaffPolicies, toggleRelationshipStrength } from '../core/planning.ts';

const focus = (selector: string) => document.querySelector<HTMLElement>(selector)?.focus();

export type ConstraintKey = 'hardConstraints' | 'softConstraints';

// The Rules page's changes (planning.ts). Each change saves and calls render(); a refused change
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
  setBlockWeight(position: number, value: string) {
    const block = blockPolicyModel().blocks[position];
    if (!block) return;
    if (!setBlockWeight(block, value)) render();
    else focus(`[data-block-weight="${position}"]`);
  },
  prefillClashWeights: () => prefillClashWeights(),
  setClashWeight(courseA: string, courseB: string, value: string) {
    if (!setClashWeight(courseA, courseB, value)) render();
  },
  removeClashWeight: (courseA: string, courseB: string) => removeClashWeight(courseA, courseB),
  setStaffPolicies: (index: number, mode: 'labs-coordinator' | 'lecs-team' | 'reset') => setCourseStaffPolicies(index, mode),
  toggleStrength: (key: 'standardRules' | 'orderRules', index: number) => toggleRelationshipStrength(key, index),
};
