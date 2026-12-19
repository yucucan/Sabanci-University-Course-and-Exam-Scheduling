// A browser that saved a workspace before the rule lists and the course intake fields existed: the save
// opens with its own courses, gains the planning rules, and leaves the intake fields blank.
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';

let core: typeof import('./app.ts');
beforeAll(async () => {
  await boot('small', (example) => {
    // The data.js example has neither rule lists nor intake fields, as such a save did not.
    const old = example as unknown as Record<string, any>;
    delete old.hardConstraints;
    delete old.softConstraints;
    old.courses[0].name = 'Saved before the rules';
    return { 'defterdar-proposal-v2': JSON.stringify(old) };
  });
  core = await import('./app.ts');
});

test('keeps the saved courses, adds the planning rules, and leaves the intake fields blank', async () => {
  const { planningRuleExamples } = await import('./planning.ts');
  expect(core.data.courses[0].code).toBe(window.EXAMPLE_DATA.courses[0].code);
  expect(core.data.courses[0].name).toBe('Saved before the rules');
  expect(core.data.hardConstraints).toHaveLength(planningRuleExamples.hardConstraints.length);
  expect(core.data.courses[0].credits).toBe('');
});
