// Classes that the same students attend, as the solver plans them (docs/MODEL_SPEC.md, C16).
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { at, small } from '../test/small.ts';

let workspace: typeof import('./workspace.ts');
let placement: typeof import('./placement.ts');
beforeAll(async () => {
  await boot();
  workspace = await import('./workspace.ts');
  placement = await import('./placement.ts');
});
const noon = (room: string) => at('MONDAY', '09:40', '10:30', room);
const titles = () => workspace.workspaceIssues().filter((i) => i.severity === 'error').map((i) => i.title);
const mayBe = (name: string, session: (n: string) => object) => {
  const index = placement.buildFastPlacementIndex(workspace.allSessions());
  const { rule } = placement.probeSessionSlotFast(session(name) as never, { day: 'MONDAY', start: '09:40', end: '10:30' }, [...index.roomByCode.values()], index);
  return rule !== 'Academic block violation: G';
};

test('the only lab and the only recitation of a course in a group are not at once', async () => {
  for (const [policy, labs, wrong] of [[undefined, 1, 1], ['Multi-Section Choice', 1, 1], [undefined, 2, 0], ['All-Pairs', 1, 0], ['Off', 1, 0]] as const) {
    const lab = { name: 'A 1.L1', ...noon('R0') };
    const { session } = await small({
      courses: [{ code: 'A 1', labs: [lab, ...(labs > 1 ? [{ name: 'A 1.L2', instructor: 'Cem K', ...at('FRIDAY', '09:40', '10:30') }] : []), { name: 'A 1.R1', activityType: 'Recitation', instructor: 'Bob M', ...noon('R1') }] }, { code: 'B 1' }],
      inputs: { course: { tables: { academic_blocks: [{ block: 'G', course: 'A 1' }, { block: 'G', course: 'B 1' }] }, ...(policy ? { blockPolicies: { G: policy } } : {}) } },
    });
    expect(titles().filter((t) => t.startsWith('Academic block violation'))).toHaveLength(wrong);
    expect(mayBe('A 1.R1', session)).toBe(!wrong);
  }
});
