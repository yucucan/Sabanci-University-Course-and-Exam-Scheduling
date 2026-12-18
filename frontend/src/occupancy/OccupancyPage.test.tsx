// Room occupancy: the heatmap's teaching blocks and weekends, the block inspector with its scope filters
// and sort, and a room's own timetable.
import { beforeAll, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, change, click, one } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let reset: (page: string) => void;
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  ({ resetViewFilters: reset } = await import('../core/proposal.ts'));
});

const cells = () => all('.heat-cell');

describe('the heatmap', () => {
  test('uses teaching blocks, and shows weekends only when asked', () => {
    app.route('occupancy');
    expect(cells()).toHaveLength(53);
    expect(document.querySelector('#occupancy-step')).toBeNull();
    click('#occupancy-weekends');
    expect(cells()).toHaveLength(75);
    const monday = one('[data-inspect-day="MONDAY"]');
    expect(monday.dataset.inspectStart).toBe('08:40');
    expect(monday.dataset.inspectEnd).toBe('09:30');
  });

  test('a configured late weekend block appears; hiding weekends closes it', () => {
    core.data.timeStructure.push({ day: 'Saturday', start: '20:40', end: '21:30' });
    app.route('occupancy');
    click('[data-inspect-day="SATURDAY"][data-inspect-start="20:40"]');
    click('#occupancy-weekends');
    expect(document.querySelector('#slot-heading')).toBeNull();
    expect(cells()).toHaveLength(53);
    core.data.timeStructure.pop();
  });

  test('inspecting a block lists every room in scope; the filters and sort apply to it', () => {
    click('[data-inspect-day="MONDAY"][data-inspect-start="08:40"]');
    expect(document.activeElement).toBe(one('#slot-heading'));
    const rooms = core.data.classrooms.length;
    expect(all('#slot-inspector .slot-room')).toHaveLength(rooms);
    change('#room-min-seats', '82');
    expect(all('.room-shortcuts>a')).toHaveLength(2);
    expect(all('#slot-inspector .slot-room')).toHaveLength(2);
    click('#reset-room-filters');
    expect(all('.room-shortcuts>a')).toHaveLength(rooms);
    change('#occupancy-sort', 'capacity-desc');
    expect(one('.room-shortcuts>a').textContent).toContain('DEMO-201');
    reset('occupancy');
  });
});

describe("a room's timetable", () => {
  test('shows its classes, weekends on request, and opens the studio on it', async () => {
    const { scheduledSessions } = await import('../core/occupancy.ts');
    app.route('occupancy/room/DEMO-101');
    const room = core.data.classrooms.find((r) => r.code === 'DEMO-101')!;
    expect(one('h1').textContent).toBe(room.name && room.name !== room.code ? room.code + ' · ' + room.name : room.code);
    expect(all('.proposal-day-track')).toHaveLength(5);
    const classes = scheduledSessions().filter((s) => s.classroom === 'DEMO-101').length;
    expect(classes).toBeGreaterThan(0);
    expect(all('.proposal-calendar .session-card')).toHaveLength(classes);
    expect(all('.proposal-calendar .session-card.is-selected')).toHaveLength(0);
    expect(one<HTMLSelectElement>('#room-switcher').value).toBe('DEMO-101');
    click('#room-weekends-toggle');
    expect(all('.proposal-day-track')).toHaveLength(7);
    click('#room-weekends-toggle');
    click('#room-edit-studio-btn');
    expect(location.hash).toBe('#timetable');
    app.render();
    expect(one<HTMLSelectElement>('#timetable-classroom').value).toBe('DEMO-101');
    reset('timetable');
  });

  test('an unknown room says so', () => {
    app.route('occupancy/room/NOPE');
    expect(one('h1').textContent).toBe('Classroom not found');
  });
});
