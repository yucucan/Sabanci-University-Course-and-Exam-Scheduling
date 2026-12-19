// Teaching staff: the finder's search, sort and time window, the weekly view's inspector, and a person's schedule.
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, change, click, one, sortedNames, type } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let reset: (page: string) => void;
let core: typeof import('../core/app.ts');
let staff: typeof import('../core/staff.ts');
beforeAll(async () => {
  app = await boot();
  ({ resetViewFilters: reset } = await import('../core/proposal.ts'));
  core = await import('../core/app.ts');
  staff = await import('../core/staff.ts');
});

const results = () => all<HTMLTableRowElement>('.staff-result');
const names = () => all('.staff-result .room-name strong').map((el) => el.textContent!);

describe('the staff finder', () => {
  beforeEach(() => {
    reset('instructors');
    app.route('instructors');
  });

  test('lists everyone, with its filters closed and the whole teaching day chosen', () => {
    expect(results()).toHaveLength(10);
    expect(one('#view-filter-panel').hidden).toBe(true);
    expect(one('#view-sort-panel').hidden).toBe(true);
    click('[data-toggle-controls="filters"]');
    expect(one('#view-filter-panel').hidden).toBe(false);
    click('[data-toggle-controls="filters"]');
    expect(one('#view-filter-panel').hidden).toBe(true);
    expect(one<HTMLSelectElement>('#staff-day').value).toBe('');
    expect(one<HTMLInputElement>('#staff-start').value).toBe('08:40');
    expect(one<HTMLInputElement>('#staff-end').value).toBe('19:30');
  });

  test('search ignores Turkish letters', () => {
    type('#staff-search', 'ipek');
    expect(results()).toHaveLength(1);
    expect(results()[0].textContent).toContain('İpek Demo');
    type('#staff-search', '');
    expect(results()).toHaveLength(10);
  });

  test('sorts by hours and by name', () => {
    change('#view-sort', 'hours-desc');
    expect(results()[0].textContent).toContain('Deniz Demo');
    change('#view-sort', 'hours');
    const hours = results().map((row) => Number(row.cells[3].textContent!.match(/^[\d.]+/)![0]));
    expect(hours).toEqual([...hours].sort((a, b) => a - b));
    change('#view-sort', 'name-desc');
    expect(names()).toEqual(sortedNames(names(), true));
  });

  test('"Show in weekly view" opens the chosen block; the inspector keeps the sort', () => {
    change('#view-sort', 'name-desc');
    change('#staff-day', 'MONDAY');
    change('#staff-start', '09:40');
    change('#staff-end', '10:30');
    click('#staff-show-heatmap');
    expect(location.hash).toBe('#instructors/occupancy');
    app.render();
    expect(one('#staff-slot-heading').textContent!.replace(/\s/g, '')).toBe('MONDAY·09:40–10:30');
    const inspected = all('#staff-slot-inspector .slot-room strong').map((el) => el.textContent!);
    expect(inspected).toHaveLength(core.data.instructors.length);
    expect(inspected).toEqual(sortedNames(inspected, true));
    click('[data-staff-slot-day="TUESDAY"]');
    expect(document.activeElement).toBe(one('#staff-slot-heading'));
    expect(one('#staff-slot-heading').textContent!.startsWith('TUESDAY')).toBe(true);
    click('[data-staff-role="Teaching Assistant"]');
    const assistants = core.data.instructors.filter((p) => staff.staffRole(p) === 'Teaching Assistant');
    expect(all('#staff-slot-inspector .slot-room')).toHaveLength(assistants.length);
  });
});

describe("a person's schedule", () => {
  test('shows their classes with their role, and opens the studio on them', () => {
    const person = core.data.instructors.find((p) => staff.sessionsForStaff(p, true).length)!;
    app.route('instructors/schedule/' + encodeURIComponent(person.email));
    expect(one('h1').textContent).toBe(person.name + ' ' + person.surname);
    const cards = all('.proposal-calendar .session-card');
    expect(cards).toHaveLength(staff.sessionsForStaff(person, true).length);
    expect(cards.every((card) => card.querySelector('.assignment-role'))).toBe(true);
    click('#staff-edit-studio-btn');
    expect(location.hash).toBe('#timetable');
    app.render();
    expect(one<HTMLSelectElement>('#timetable-instructor').value).toBe(person.name + ' ' + person.surname);
    reset('timetable');
  });

  test('an unknown address says so', () => {
    app.route('instructors/schedule/nobody%40example.com');
    expect(one('h1').textContent).toBe('Staff member not found');
  });
});
