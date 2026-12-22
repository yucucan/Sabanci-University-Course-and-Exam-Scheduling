// Rules: Hard/Soft conversions and importance with Undo, text shown as text, the Sort list, standard rules,
// block and staff policies, the standard-rule table, and linking staff to a rule in the record dialog.
import { beforeAll, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, change, click, one, sortedNames, type } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let workspace: typeof import('../core/workspace.ts');
let hardCount: number;
let softCount: number;
let original: string;
const rules = () => JSON.stringify([core.data.hardConstraints, core.data.softConstraints]);
const undo = (times = 1) => {
  for (let i = 0; i < times; i++) click('#undo');
};
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  workspace = await import('../core/workspace.ts');
  app.route('rules');
  hardCount = core.data.hardConstraints.length;
  softCount = core.data.softConstraints.length;
  original = rules();
});

test('rules have no source field, and soft rules start in order of importance', () => {
  expect(document.querySelector('[name="source"]')).toBeNull();
  expect(core.schemas.hardConstraints.some((s) => s.key === 'source')).toBe(false);
  const importance = all<HTMLInputElement>('.soft [data-rule-importance]').map((input) => Number(input.value));
  expect(importance).toEqual([...importance].sort((a, b) => b - a));
});

test('a conversion keeps the text and importance, accepts zero, refuses 101, and Undo restores each step', () => {
  change('[data-constraint-type="hardConstraints"][data-index="0"]', 'Soft');
  expect(core.data.hardConstraints).toHaveLength(hardCount - 1);
  expect(core.data.softConstraints).toHaveLength(softCount + 1);
  expect(core.data.softConstraints.at(-1)!.importance).toBe(50);
  change(`[data-rule-importance="${softCount}"]`, '0');
  expect(core.data.softConstraints.at(-1)!.importance).toBe(0);
  change(`[data-rule-importance="${softCount}"]`, '101');
  expect(core.data.softConstraints.at(-1)!.importance).toBe(0);
  expect(one<HTMLInputElement>(`[data-rule-importance="${softCount}"]`).value).toBe('0');
  change(`[data-constraint-type="softConstraints"][data-index="${softCount}"]`, 'Hard');
  // A rule turned Hard keeps its importance, for when it turns Soft again.
  expect((core.data.hardConstraints.at(-1) as { importance?: number }).importance).toBe(0);
  change(`[data-constraint-type="hardConstraints"][data-index="${hardCount - 1}"]`, 'Soft');
  expect(core.data.softConstraints.at(-1)!.importance).toBe(0);
  expect(workspace.validateImport(core.clone(core.data)).softConstraints.at(-1)!.importance).toBe(0);
  undo(4);
  expect(rules()).toBe(original);
  click('[data-convert-rule="standardRules"]');
  expect(core.data.standardRules[0].enforcement).toBe('Soft');
  undo();
  expect(core.data.standardRules[0].enforcement).toBe('Hard');
});

test('text shows as text; the Sort list orders by name; a duplicate name refuses a move', () => {
  workspace.checkpoint();
  core.data.hardConstraints[0].requirement = 'Test revision <script>bad</script>';
  core.render();
  expect(all('.hard .constraint-card p').some((p) => p.textContent!.includes('<script>bad</script>'))).toBe(true);
  expect(all('.constraint-card script')).toHaveLength(0);
  undo();
  change('#view-sort', 'name-desc');
  const names = all('.soft .constraint-card h3').map((h) => h.textContent!);
  expect(names).toEqual(sortedNames(names, true));
  change('#view-sort', 'default');
  workspace.checkpoint();
  core.data.softConstraints.push({ ...core.data.hardConstraints[0], importance: 10 });
  core.render();
  change('[data-constraint-type="hardConstraints"][data-index="0"]', 'Soft');
  expect(core.data.hardConstraints).toHaveLength(hardCount);
  expect(one<HTMLSelectElement>('[data-constraint-type="hardConstraints"][data-index="0"]').value).toBe('Hard');
  undo();
  expect(core.data.softConstraints).toHaveLength(softCount);
});

test('block and batch staff policies apply and undo', () => {
  const block = document.querySelector<HTMLSelectElement>('[data-std-block-policy]');
  if (block) {
    const index = Number(block.dataset.stdBlockPolicy);
    change('[data-std-block-policy]', 'Lectures Only');
    expect(core.data.standardRules[index].blockPolicy).toBe('Lectures Only');
    expect(one<HTMLSelectElement>('[data-std-block-policy]').value).toBe('Lectures Only');
    undo();
    expect(core.data.standardRules[index].blockPolicy).toBeUndefined();
  }
  const batch = document.querySelector<HTMLElement>('[data-batch-staff-policy="reset"]');
  if (batch) {
    const course = Number(batch.dataset.courseIdx);
    click(`[data-batch-staff-policy="lecs-team"][data-course-idx="${course}"],[data-batch-staff-policy="labs-coordinator"][data-course-idx="${course}"]`);
    const { sections, labs } = core.data.courses[course];
    expect([...(sections || []), ...(labs || [])].some((s) => s.staffPolicy)).toBe(true);
    undo();
  }
  expect(rules()).toBe(original);
});

test('the standard rules table searches and sorts; an importance over 100 does not import', () => {
  const table = '.data-table[data-key="standardRules"]';
  const rows = () => all<HTMLTableRowElement>(`${table} tbody tr`);
  const first = core.data.standardRules[0].name;
  type(`${table} .search`, first);
  expect(rows().length).toBeGreaterThanOrEqual(1);
  expect(rows().every((row) => row.textContent!.includes(first))).toBe(true);
  type(`${table} .search`, '');
  expect(rows()).toHaveLength(core.data.standardRules.length);
  click(`${table} [data-sort="name"]`);
  click(`${table} [data-sort="name"]`);
  expect(one(`${table} [data-sort="name"]`).closest('th')!.getAttribute('aria-sort')).toBe('descending');
  const names = rows().map((row) => row.cells[0].textContent!);
  expect(names).toEqual([...names].sort((a, b) => b.localeCompare(a, undefined, { numeric: true })));
  const invalid = core.clone(core.data);
  invalid.softConstraints[0].importance = 101;
  expect(() => workspace.validateImport(invalid)).toThrow();
});

test('a rule can name teaching staff; the link follows a rename, and shows on the person', () => {
  click('[data-action="add"][data-key="hardConstraints"]');
  const form = one<HTMLFormElement>('#edit-form');
  const picker = form.querySelector('.constraint-staff-picker')!;
  const independent = picker.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  const select = picker.querySelector('select')!;
  expect(independent.checked).toBe(true);
  expect(picker.querySelector<HTMLElement>('.constraint-staff-controls')!.hidden).toBe(true);
  independent.click();
  expect(select.checkValidity()).toBe(false);
  const chosen = [' · Instructor · ', ' · Teaching Assistant · ', ' · Learning Assistant · ']
    .map((role) => [...select.options].find((option) => option.textContent!.includes(role))!.value);
  const add = (email: string) => {
    select.value = email;
    select.dispatchEvent(new Event('change', { bubbles: true }));
    picker.querySelector<HTMLButtonElement>('.constraint-staff-add button')!.click();
  };
  chosen.forEach(add);
  picker.querySelector<HTMLButtonElement>('[data-remove-staff]')!.click();
  expect(picker.querySelectorAll('[data-remove-staff]')).toHaveLength(2);
  add(chosen[0]);
  expect(select.checkValidity()).toBe(true);
  const fields = form.elements as unknown as Record<string, HTMLInputElement>;
  fields.name.value = 'Linked staff test';
  fields.scope.value = 'Teaching team';
  fields.requirement.value = 'Review this requirement with the teaching team.';
  form.querySelector<HTMLButtonElement>('[type="submit"]')!.click();
  const emails = [...chosen].sort();
  expect([...core.data.hardConstraints.at(-1)!.staffEmails!].sort()).toEqual(emails);
  expect(one(`[data-constraint-key="hardConstraints"][data-constraint-index="${hardCount}"]`).querySelectorAll('.constraint-staff a')).toHaveLength(3);

  change(`[data-constraint-type="hardConstraints"][data-index="${hardCount}"]`, 'Soft');
  expect([...workspace.validateImport(core.clone(core.data)).softConstraints.at(-1)!.staffEmails!].sort()).toEqual(emails);
  expect(() => workspace.validateImport({ ...core.clone(core.data), hardConstraints: [{ ...core.data.hardConstraints[0], staffEmails: ['unknown@example.com'] }] }))
    .toThrow(/existing teaching staff/);
  const person = core.data.instructors.findIndex((p) => p.email === emails[0]);
  expect(workspace.referenceLinks('instructors', core.data.instructors[person]).some((link) => link.prop === 'staffEmails')).toBe(true);

  app.route(`instructors/edit/${person}`);
  const linked = one(`[data-action="edit"][data-key="softConstraints"][data-index="${softCount}"]`);
  expect(linked.textContent).toBe('Linked staff test');
  linked.click();
  expect([...(form.elements.namedItem('staffEmails') as HTMLSelectElement).selectedOptions].map((o) => o.value).sort()).toEqual(emails);
  const editIndependent = form.querySelector<HTMLInputElement>('.constraint-independent input')!;
  expect(editIndependent.checked).toBe(false);
  editIndependent.click();
  form.querySelector<HTMLButtonElement>('[type="submit"]')!.click();
  expect(core.data.softConstraints.at(-1)!.staffEmails).toHaveLength(0);
  expect(document.querySelector(`[data-action="edit"][data-key="softConstraints"][data-index="${softCount}"]`)).toBeNull();
  undo(3);
  expect(rules()).toBe(original);
});

test('renaming a person renames them in the rules that name them', async () => {
  const { inspectWorkspace } = await import('../core/schedule-review.ts');
  const email = core.data.instructors[0].email;
  expect(inspectWorkspace(core.clone(core.data), () => {
    core.data.hardConstraints.push({ ...core.data.hardConstraints[0], name: 'Renamed staff test', staffEmails: [email] });
    const person = core.data.instructors[0];
    workspace.renameReferences('instructors', person, { ...person, email: 'renamed@example.com' });
    return core.data.hardConstraints.at(-1)!.staffEmails!.includes('renamed@example.com');
  })).toBe(true);
});

test('the page has the staff-role and academic-block policy panels', () => {
  app.route('rules');
  expect(document.querySelector('#role-block-policy-panel')).not.toBeNull();
  expect(document.querySelector('#block-policy-table')).not.toBeNull();
});

test('academic blocks can be overridden to Soft (Weighted) or Off, and course-pair clash weights pre-fill, edit, remove and undo', () => {
  const saved = core.clone(core.data);
  try {
    app.route('rules');
    const firstBlockSelect = document.querySelector<HTMLSelectElement>('[data-std-block-policy="0"]')!;
    expect(firstBlockSelect).not.toBeNull();
    change('[data-std-block-policy="0"]', 'Soft (Weighted)');
    expect(core.data.standardRules[0].blockPolicy).toBe('Soft (Weighted)');
    change('[data-block-weight="0"]', '75');
    expect(core.data.standardRules[0].importance).toBe(75);
    change('[data-std-block-policy="0"]', 'Off');
    expect(core.data.standardRules[0].blockPolicy).toBe('Off');

    expect(document.querySelector('#clash-weights-panel')).not.toBeNull();
    click('#prefill-clash-weights');
    expect((core.data.modelInputs?.course?.clashWeights || []).length).toBeGreaterThan(0);

    const firstA = one<HTMLSelectElement>('#clash-course-a').options[0].value;
    const secondB = one<HTMLSelectElement>('#clash-course-b').options[1].value;
    change('#clash-course-a', firstA);
    change('#clash-course-b', secondB);
    one<HTMLInputElement>('#clash-new-weight').value = '88';
    click('#add-clash-weight');
    const entry = (core.data.modelInputs?.course?.clashWeights || []).find(
      (r) => (r.courseA === firstA && r.courseB === secondB) || (r.courseA === secondB && r.courseB === firstA),
    );
    expect(entry?.weight).toBe(88);

    // Record dialog on standardRules accepts Soft (Weighted) and Off blockPolicy, and validateImport checks modelInputs
    click('[data-action="edit"][data-key="standardRules"][data-index="0"]');
    const form = one<HTMLFormElement>('#edit-form');
    const bpSelect = form.elements.namedItem('blockPolicy') as HTMLSelectElement;
    expect([...bpSelect.options].map((o) => o.value)).toEqual(
      expect.arrayContaining(['Soft (Weighted)', 'Off']),
    );
    bpSelect.value = 'Soft (Weighted)';
    form.querySelector<HTMLButtonElement>('[type="submit"]')!.click();
    expect(core.data.standardRules[0].blockPolicy).toBe('Soft (Weighted)');
    expect(workspace.validateImport(core.clone(core.data)).standardRules[0].blockPolicy).toBe('Soft (Weighted)');

    const badImport = core.clone(core.data);
    badImport.modelInputs = { course: { clashWeights: [{ courseA: 'CS201', courseB: 'CS201', weight: 50 }] } };
    expect(() => workspace.validateImport(badImport)).toThrow(/clash weights/i);

    // Renaming a course updates and re-canonicalizes clashWeights
    const targetCourse = core.data.courses.find((c) => c.code === firstA)!;
    workspace.renameReferences('courses', targetCourse, { ...targetCourse, code: 'ZZ999' });
    const renamedEntry = (core.data.modelInputs?.course?.clashWeights || []).find(
      (r) => r.courseA === secondB && r.courseB === 'ZZ999',
    );
    expect(renamedEntry?.weight).toBe(88);
  } finally {
    core.setData(saved);
    core.render();
  }
});
