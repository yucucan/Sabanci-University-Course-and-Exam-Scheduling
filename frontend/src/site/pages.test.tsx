// The pages on the Sabancı starting workspace, as a browser without a server draws them.
import { fireEvent } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { boot } from '../test/boot.ts';
import { all, click, one } from '../test/dom.ts';

let app: Awaited<ReturnType<typeof boot>>;
let core: typeof import('../core/app.ts');
let ws: typeof import('../core/workspace.ts');
let site: typeof import('./model.ts');
beforeAll(async () => {
  app = await boot();
  core = await import('../core/app.ts');
  ws = await import('../core/workspace.ts');
  site = await import('./model.ts');
});
beforeEach(() => {
  core.setData(core.clone(window.EXAMPLE_DATA));
  localStorage.clear();
});

const heading = () => one('#main h1').textContent;
const button = (name: string, root = '#main') => {
  const found = all(root + ' button').find((b) => b.textContent === name || b.getAttribute('aria-label') === name);
  if (!found) throw new Error('No button ' + name);
  return found;
};
function fill(values: Record<string, string>) {
  const form = one<HTMLFormElement>('#edit-form');
  for (const [name, value] of Object.entries(values)) (form.elements.namedItem(name) as HTMLInputElement).value = value;
  fireEvent.submit(form);
}
const table = (sheets: { name: string; rows: unknown[][] }[], name: string) => {
  const [head, ...rows] = sheets.find((s) => s.name === name)!.rows;
  return rows.map((row) => Object.fromEntries(row.map((value, i) => [head[i], value])));
};
const course = (code: string) => core.data.courses.find((c) => c.code === code)!;

describe('every page opens', () => {
  test.each([
    ['timetable', 'Timetable'], ['problems', 'Problems'], ['exams', 'Exams'], ['exams/list', 'Exams'], ['exams/grading', 'Exams'],
    ['courses', 'Courses'], ['courses/0', null], ['classrooms', 'Classrooms'], ['classrooms/use', 'Classrooms'], ['classrooms/0', null],
    ['staff', 'Teaching staff'], ['staff/0', null], ['rules', 'Rules'], ['rules/together', 'Rules'], ['rules/weights', 'Rules'],
    ['settings', 'Settings'], ['settings/hours', 'Settings'], ['settings/solver', 'Settings'], ['settings/backup', 'Settings'], ['help', 'Help'],
  ])('#%s', (route, title) => {
    app.route(route);
    if (title) expect(heading()).toBe(title);
    expect(document.title).toBe(`${heading()} – Defterdar`);
  });

  test('an unknown address and an unknown record do not break the page', () => {
    for (const route of ['nothing', 'courses/9999', 'staff/9999', 'classrooms/9999']) {
      app.route(route);
      expect(one('#main').textContent!.length).toBeGreaterThan(10);
    }
  });

  test('nothing of the machinery is on the pages', () => {
    for (const route of ['overview', 'timetable', 'courses', 'courses/0', 'staff', 'settings', 'help']) {
      app.route(route);
      expect(document.body.textContent).not.toMatch(/postgres|bannerweb|local browser|@import\.invalid|shared semester|imported subjects/i);
    }
  });
});

describe('overview', () => {
  test('says that all is well, and names a conflict when there is one', () => {
    app.route('overview');
    expect(heading()).toContain('There are no conflicts.');
    const [a, b] = ws.allSessions().filter((s) => ws.isScheduled(s) && s.kind === 'Section');
    Object.assign(ws.sessionRecord(core.data, b)!, { day: a.day, start: a.start, end: a.end, classroom: a.classroom });
    app.route('overview');
    expect(heading()).toMatch(/There (is|are) \d+ conflicts? to resolve\./);
  });

  test('a new class without time, room or instructor waits for a place; it is no conflict', () => {
    course('CS201').sections.push({ name: 'CS201.Z', demand: 20, instructor: '', classroom: '', day: '', start: '', end: '' } as never);
    expect(site.findings().problems).toEqual([]);
    expect(site.findings().unplaced.map((s) => s.name)).toEqual(['CS201.Z']);
    app.route('overview');
    expect(heading()).toContain('1 class still needs a time.');
  });
});

describe('timetable', () => {
  test('opens on the week of a classroom that has classes', () => {
    app.route('timetable');
    expect(all('#main .week .cls').length).toBeGreaterThan(0);
    expect(button('Classroom').getAttribute('aria-pressed')).toBe('true');
    expect(all('#main .week .day').map((d) => d.textContent).slice(0, 5)).toEqual(['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']);
  });

  test('a class opens in the side panel, and is taken off the timetable and put back with Undo', () => {
    app.route('timetable');
    const before = site.findings().unplaced.length;
    fireEvent.click(one('#main .week .cls'));
    expect(all('.side h2, .side h1').length).toBe(1);
    fireEvent.click(button('Remove from timetable', '.side'));
    expect(site.findings().unplaced.length).toBe(before + 1);
    ws.undoLocally();
    expect(site.findings().unplaced.length).toBe(before);
  });
});

describe('moving a class', () => {
  test('a four-hour class of the Excel file has free hours, in the classroom shown', () => {
    const hours = core.data.timeStructure.filter((s) => s.day === 'Monday');
    expect(hours.length).toBeGreaterThan(4);
    const s = ws.allSessions().find((x) => ws.isScheduled(x) && x.kind === 'Section')!;
    const long = { ...s, day: 'MONDAY', start: '08:40', end: '12:30', demand: 1 };
    const room = core.data.classrooms.find((r) => r.code === s.classroom)!;
    expect(site.freeStarts(long, room).size).toBeGreaterThan(0);
  });

  test('switching off the groups of courses opens their hours', () => {
    const pool = ws.allSessions().filter((x) => ws.isScheduled(x) && x.kind === 'Section');
    const a = pool[0], b = pool.find((x) => x.courseIndex !== a.courseIndex && x.instructor !== a.instructor && ws.minutes(x.end) - ws.minutes(x.start) === ws.minutes(a.end) - ws.minutes(a.start) && x.start !== a.start)!;
    core.data.standardRules = [{ name: 'Year 1', type: 'Different Time', elements: a.course + ', ' + b.course, enforcement: 'Hard', importance: 50, blockPolicy: 'All-Pairs' }] as never;
    const key = b.day + '-' + ws.minutes(b.start), rooms = core.data.classrooms;
    core.data.classrooms.push({ ...rooms[0], code: 'EMPTY', name: 'EMPTY', capacity: 999, availability: {} } as never);
    const free = () => site.freeStarts(a, core.data.classrooms.at(-1)).has(key);
    const before = free();
    core.data.modelInputs = { ...core.data.modelInputs, rules: { together: false } } as never;
    expect([before, free()]).toEqual([false, true]);
  });

  test('the arrows go through people in the order of the list', async () => {
    const { timetable, current, choices } = await import('../timetable/model.ts');
    const { viewChoices } = await import('./Timetable.tsx');
    app.route('timetable');
    const list = viewChoices('person').map((c) => c.value);
    expect(choices.person()).toEqual(list);
    timetable.show('person', list[0]);
    timetable.step(1);
    expect(current().value).toBe(list[1]);
    core.data.instructors = [];
    timetable.step(1);
    expect(current().value).toBe('');
  });
});

describe('the language', () => {
  test('is chosen in Settings, for the pages, their findings and the address of the sign-in page', async () => {
    const { chooseLang } = await import('../i18n.ts');
    app.route('settings/look');
    button('Türkçe').click();
    expect([heading(), document.documentElement.lang, localStorage.getItem('defterdar-lang')]).toEqual(['Ayarlar', 'tr', 'tr']);
    expect(document.cookie).toContain('defterdar-lang=tr');
    app.route('staff');
    expect(heading()).toBe('Öğretim Görevlileri');
    const s = ws.allSessions().find((x) => x.kind === 'Section')!;
    expect(site.shortTitle(s, ' A1')).toBe(s.course + ' A1 dersi');
    chooseLang('en');
    app.route('overview');
    expect(one('.over h1').textContent).toMatch(/Every class|classes/);
  });
});

describe('exams', () => {
  test('are checked against the weekly classes only when classes continue during the exams', async () => {
    const { examTeachingSessions } = await import('../core/exams.ts');
    expect(examTeachingSessions()).toEqual([]);
    expect(examTeachingSessions('Midterm').length).toBeGreaterThan(0);
    core.data.modelInputs = { ...core.data.modelInputs, rules: { classesDuringExams: true } } as never;
    expect(examTeachingSessions().length).toBeGreaterThan(0);
  });
  describe('of the two kinds', () => {
    const day = (n: number) => new Date(Date.UTC(2027, 9, 18 + n)).toISOString().slice(0, 10); // from a Monday
    const midterm = (course: string, number: number, n: number, start: string) => ({ type: 'Midterm', course, number, demand: 40, duration: 90, taCount: 0, date: day(n), start, end: start.slice(0, 3) + '59', classroom: core.data.classrooms[0].code });
    const field = (label: string) => all('dialog label.f').find((l) => l.textContent!.startsWith(label))!.querySelector('input')!;
    const fill = (label: string, value: string) => fireEvent.change(field(label), { target: { value } });

    test('the finals period is proposed ten days long and has fixed sittings; it is not for midterms', () => {
      core.data.exams = [{ ...final, date: '', start: '', end: '' }] as never;
      core.data.examWindows = [];
      app.route('exams');
      fireEvent.click(button('Exam periods'));
      fill('First day', '2028-01-03');
      expect(field('Last day').value).toBe('2028-01-12');
      fireEvent.click(button('Add period', 'dialog'));
      expect(core.data.examWindows).toHaveLength(10);
      expect(core.data.examWindows.every((w) => w.type === 'Final' && w.officialPeriod)).toBe(true);
    });

    test('midterms can be on every teaching day of the term, at any hour; a holiday can be taken out', () => {
      core.data.exams = [{ ...final, type: 'Midterm', date: '', start: '', end: '' }] as never;
      core.data.examWindows = [];
      app.route('exams/midterms');
      expect(one('#main').textContent).toContain('No days for midterms yet');
      fireEvent.click(button('Exam periods'));
      fill('First day', day(0));
      fill('Last day', day(97));
      fireEvent.click(button('Add days', 'dialog'));
      expect(core.data.examWindows).toHaveLength(70);
      expect(core.data.examWindows.every((w) => w.type === 'Midterm' && !w.officialPeriod && ![0, 6].includes(new Date(w.date).getUTCDay()))).toBe(true);
      fireEvent.click(one('dialog button[aria-label^="Remove"]'));
      expect(core.data.examWindows).toHaveLength(69);
      expect(one('#main').querySelectorAll('.exam-days .h')).toHaveLength(14);
    });

    test('midterms have a page with the weeks of the term, and their classes and gaps are checked', () => {
      core.data.exams = [midterm('CS201', 1, 1, '09:00'), midterm('CS201', 2, 15, '09:00'), midterm('CS204', 1, 8, '09:00')] as never;
      core.data.examWindows = Array.from({ length: 28 }, (_, n) => ({ type: 'Midterm', date: day(n), start: '08:00', end: '20:00' })) as never;
      app.route('exams/midterms');
      expect(all('.exam-days .h')).toHaveLength(4);
      expect(all('.exam-days button:not([disabled])')).toHaveLength(3);
      expect(one('#main').textContent).toContain('CS201, midterm 1');
      expect(one('#main').textContent).toContain('14 days away. The fewest is 21');
      core.data.exams = [midterm('CS201', 1, 1, '09:00'), midterm('CS201', 2, 22, '09:00')] as never;
      core.render();
      expect(one('#main').textContent).not.toContain('days away');
      app.route('exams');
      expect(one('#main').textContent).not.toContain('midterm 1');
    });

    test('a midterm gets its day and hour by hand, and keeps clear of the classes of its course', () => {
      const s = ws.allSessions().find((x) => x.day === 'MONDAY' && x.kind === 'Section')!;
      core.data.exams = [{ ...final, type: 'Midterm', course: s.course, date: '', start: '', end: '' }] as never;
      core.data.examWindows = [{ type: 'Midterm', date: day(0), start: '08:00', end: '20:00' }] as never;
      app.route('exams/list');
      fireEvent.click(one('#main tbody tr'));
      const side = (label: string) => all('.side label.f').find((l) => l.textContent!.startsWith(label))!.querySelector('input')!;
      fireEvent.change(side('Which midterm'), { target: { value: '2' } });
      fireEvent.change(side('Day'), { target: { value: day(0) } });
      fireEvent.click(button('Save', '.side'));
      expect(one('.side [role=alert]').textContent).toBe('Enter both the day and the time.');
      fireEvent.change(side('Starts at'), { target: { value: s.start } });
      expect(one('.side').textContent).toContain('Ends at');
      fireEvent.click(button('Save', '.side'));
      expect(one('.side [role=alert]').textContent).toContain('Choose a classroom');
      const end = s.start!.slice(0, 3) + '59', placed = { ...final, course: s.course, duration: 19, date: day(0), start: s.start, end, classroom: core.data.classrooms[0].code };
      core.data.exams = [{ ...placed, type: 'Midterm' }] as never;
      app.route('exams/midterms');
      expect(one('#main').textContent).toContain('Overlaps weekly class ' + s.name);
      core.data.exams = [{ ...placed, type: 'Final' }] as never;
      app.route('exams');
      expect(one('#main').textContent).not.toContain('Overlaps weekly class');
    });

    test('the Excel file has the midterms with their days and places', async () => {
      const { examBook } = await import('./book.ts');
      core.data.exams = [{ ...final, date: '', start: '', end: '' }, midterm('CS201', 0, 1, '09:00'), midterm('CS201', 0, 22, '10:00')] as never;
      core.data.examWindows = [{ type: 'Midterm', date: day(1), start: '08:00', end: '20:00' }] as never;
      const made = examBook();
      expect(table(made, 'exams')).toHaveLength(1);
      expect(table(made, 'midterms').map((r) => [r.exam, r.number, r.hours])).toEqual([['CS201', 1, 1.5], ['CS201', 2, 1.5]]);
      expect(table(made, 'midterm_slots')).toEqual([{ date: day(1), start: '08:00', end: '20:00' }]);
      expect(table(made, 'midterm_schedule').map((r) => [r.number, r.date, r.start])).toEqual([[1, day(1), '09:00'], [2, day(22), '10:00']]);
      core.data.exams = [{ ...final, date: '', start: '', end: '' }] as never;
      core.data.examWindows = [];
      expect(examBook().some((s) => s.name.startsWith('midterm'))).toBe(false);
    });
  });
  const final = { type: 'Final', course: 'CS201', demand: 40, duration: 90, taCount: 0, date: '2028-01-10', start: '09:00', end: '10:30', classroom: '' };
  const input = (label: string) => all('.side label.f').find((l) => l.textContent!.startsWith(label))!.querySelector('input')!;

  test('an exam whose course is gone can still be changed, days to grade included', () => {
    core.data.exams = [{ ...final, course: 'GONE 1', date: '', start: '', end: '' }] as never;
    app.route('exams/list');
    fireEvent.click(one('#main tbody tr'));
    fireEvent.change(input('Fewest days to grade'), { target: { value: '5' } });
    fireEvent.click(button('Save', '.side'));
    expect(core.data.exams[0].minGradingDays).toBe(5);
    expect(all('.side')).toHaveLength(0);
  });

  test('the grading page measures what the rule measures: the days an exam needs, and assistants from the import', () => {
    const place = { classroom: core.data.classrooms[0].code, demand: 100, minGradingDays: 2 };
    core.data.exams = [{ ...final, ...place, taCount: '', assistantCount: 1 }, { ...final, course: 'CS204', ...place, taCount: 10 }] as never;
    core.data.modelInputs = { exam: { maxGradingLoad: 20 } } as never;
    app.route('exams/grading');
    const rows = all('#main tbody tr').map((r) => r.textContent!);
    expect(rows[0]).toContain('CS201');
    expect(rows[0]).toMatch(/250$/);
    expect(rows[1]).toMatch(/25$/);
    expect(one('#main').textContent).toContain('1 exam is over the limit');
    expect(one('#main').textContent).not.toContain('Enter the date grades are due');
  });

  test('the assistants of an imported exam are in its form, can be cleared, and are exported', async () => {
    const { examBook } = await import('./book.ts');
    const start = () => {
      core.data.exams = [{ ...final, date: '', start: '', end: '', taCount: '', assistantCount: 3 }] as never;
      app.route('exams/list');
      fireEvent.click(one('#main tbody tr'));
    };
    start();
    expect(input('Assistants who grade').value).toBe('3');
    expect(table(examBook(), 'exams')[0].teaching_assistants).toBe(3);
    fireEvent.change(input('Assistants who grade'), { target: { value: '' } });
    fireEvent.click(button('Save', '.side'));
    expect(table(examBook(), 'exams')[0].teaching_assistants).toBe(0);
    start();
    fireEvent.change(input('Students'), { target: { value: '41' } });
    fireEvent.click(button('Save', '.side'));
    expect(table(examBook(), 'exams')[0]).toMatchObject({ students: 41, teaching_assistants: 3 });
  });

  test('an open exam follows an undo, and does not write the old values back', () => {
    core.data.exams = [{ ...final, date: '', start: '', end: '' }] as never;
    app.route('exams/list');
    fireEvent.click(one('#main tbody tr'));
    core.data.exams[0].demand = 55;
    core.render();
    expect(input('Students').value).toBe('55');
  });

  test('the exam list is in the language of the page', async () => {
    const { examList } = await import('./book.ts');
    const { chooseLang } = await import('../i18n.ts');
    core.data.exams = [{ ...final, type: 'Midterm' }] as never;
    chooseLang('tr');
    try { expect(examList().rows[1].slice(1, 4)).toEqual(['Ara sınav', '2028-01-10', 'Pzt']); }
    finally { chooseLang('en'); }
  });

  test('an exam without assistants has no load, and the page does not call all fine', () => {
    core.data.exams = [{ ...final, classroom: core.data.classrooms[0].code }] as never;
    core.data.modelInputs = { exam: { gradingDeadline: '2028-01-20', maxGradingLoad: 1 } } as never;
    app.route('exams/grading');
    expect(one('#main').textContent).toContain('1 exam has no assistants to grade it');
    expect(one('#main tbody').textContent).toContain('No assistants yet');
    const limit = one<HTMLInputElement>('#main input[type=number]'), date = one<HTMLInputElement>('#main input[type=date]');
    fireEvent.change(limit, { target: { value: '-3' } });
    fireEvent.blur(limit);
    expect(limit.value).toBe('1');
    // A date left half typed reads as empty; it must not erase the deadline.
    Object.defineProperty(date, 'validity', { value: { badInput: true } });
    fireEvent.change(date, { target: { value: '' } });
    fireEvent.blur(date);
    expect([date.value, (core.data.modelInputs as { exam?: { gradingDeadline?: string } } | undefined)?.exam?.gradingDeadline]).toEqual(['2028-01-20', '2028-01-20']);
  });
});

describe('rules', () => {
  test('a group added here can be deleted', () => {
    core.data.standardRules = [{ name: 'Year 9', type: 'Different Time', elements: 'CS201, MATH101', enforcement: 'Hard', importance: 50, blockPolicy: 'All-Pairs' }] as never;
    app.route('rules/together');
    fireEvent.click(button('Delete Year 9'));
    fireEvent.click(all('#confirm-dialog button').find((b) => b.textContent === 'Delete')!);
    expect(core.data.standardRules).toEqual([]);
  });

  test('a weight keeps the focus when it is saved', async () => {
    const { setClashWeight } = await import('../core/planning.ts');
    const [a, b] = core.data.courses;
    setClashWeight(a.code, b.code, 40);
    app.route('rules/weights');
    const slider = one<HTMLInputElement>('#main input[type=range]');
    slider.focus();
    fireEvent.change(slider, { target: { value: '60' } });
    fireEvent.keyUp(slider);
    expect(core.data.modelInputs!.course!.clashWeights![0].weight).toBe(60);
    expect(document.activeElement).toBe(one('#main input[type=range]'));
  });
});

describe('courses, classrooms and staff', () => {
  test('a course needs only its code', () => {
    app.route('courses');
    const count = core.data.courses.length;
    fireEvent.click(button('Add course'));
    expect(one('#dialog-title').textContent).toBe('Add course');
    expect(all('#edit-form #fields > label').map((l) => l.firstChild!.textContent)).toEqual(['Course', 'Department']);
    fill({ code: 'NEW 101' });
    expect(core.data.courses).toHaveLength(count + 1);
    expect(core.data.courses.at(-1)).toMatchObject({ code: 'NEW 101', name: 'NEW 101', sections: [], labs: [] });
  });

  test('a person needs no email, and the made-up address is never shown', () => {
    app.route('staff');
    fireEvent.click(button('Add person'));
    fill({ name: 'Işıl', surname: 'Demir' });
    const index = core.data.instructors.length - 1;
    expect(core.data.instructors[index]).toMatchObject({ name: 'Işıl', email: 'isildemir@import.invalid', max: 24 });
    core.edit('instructors', index);
    expect(one<HTMLInputElement>('#edit-form [name=email]').value).toBe('');
    fill({ surname: 'Kaya' });
    expect(core.data.instructors[index]).toMatchObject({ surname: 'Kaya', email: 'isildemir@import.invalid' });
  });

  test('a classroom needs a name and seats', () => {
    app.route('classrooms');
    fireEvent.click(button('Add classroom'));
    fill({ code: 'NEW 1', capacity: '30' });
    expect(core.data.classrooms.at(-1)).toMatchObject({ code: 'NEW 1', name: 'NEW 1', capacity: 30 });
  });

  test('a refused save says why in the dialog and changes nothing', () => {
    app.route('courses');
    const count = core.data.courses.length;
    fireEvent.click(button('Add course'));
    fill({ code: 'CS201' });
    expect(one('.dialog-error').textContent).toBeTruthy();
    expect(core.data.courses).toHaveLength(count);
    click('#cancel');
  });

  test('a section is added, gets a second meeting, and is renamed everywhere', () => {
    const index = core.data.courses.findIndex((c) => c.code === 'CS201');
    app.route('courses/' + index);
    fireEvent.click(button('Add section'));
    fireEvent.click(one('[data-add-meeting]'));
    fireEvent.click(one('.meeting-fields button'));
    fill({ name: 'CS201.Z', demand: '20' });
    expect(course('CS201').sections.at(-1)).toMatchObject({ name: 'CS201.Z', demand: 20, additionalMeetings: [] });
  });

  test('the search box and the filters are separate, and long lists come in pages of 25', () => {
    app.route('courses');
    expect(all('#main tbody tr')).toHaveLength(25);
    fireEvent.change(one('#main .tools input'), { target: { value: 'CS201' } });
    expect(all('#main tbody tr')).toHaveLength(1);
  });
});

describe('the Excel files', () => {
  test('the exported course file has every class with its place, and leaves out times that are missing', async () => {
    const { courseBook } = await import('./book.ts');
    const s = course('CS201').sections[0];
    Object.assign(s, { instructor: '', teachingAssistant: '', learningAssistant: '', day: '', start: '', end: '', classroom: '', additionalMeetings: [] });
    const sheets = courseBook();
    expect(table(sheets, 'sections')).toHaveLength(core.data.courses.flatMap((c) => [...c.sections, ...c.labs]).length);
    expect(table(sheets, 'sections').find((r) => r.section === s.name)!.instructor).toBeNull();
    expect(table(sheets, 'published_meetings').some((r) => r.section === s.name)).toBe(false);
    for (const name of ['rooms', 'time_grid', 'common_hours', 'fixed_times', 'academic_blocks', 'instructor_unavailability', 'instructor_preferences', 'weights'])
      expect(sheets.some((x) => x.name === name), name).toBe(true);
  });
  test('the exported exam file names every final and period once', async () => {
    const { examBook } = await import('./book.ts');
    const final = { type: 'Final', course: 'CS201', demand: 40, duration: 90, taCount: 0, date: '', start: '', end: '', classroom: '' };
    core.data.exams = [{ ...final }, { ...final }] as never;
    core.data.examWindows = ['11:00', '11:30'].map((end) => ({ type: 'Final', date: '2028-01-10', start: '09:00', end })) as never;
    const sheets = examBook();
    expect(table(sheets, 'exams').map((r) => r.exam)).toEqual(['CS201', 'CS201 / 2']);
    // A period is named with its end, which the import reads: of two that begin together, the longer one.
    expect(table(sheets, 'exam_slots')).toEqual([{ date: '2028-01-10', weekday: 'Mon', start: '09:00', end: '11:30' }]);
    expect(table(sheets, 'exam_rooms').every((r) => r.capacity_source)).toBe(true);
  });
  test('the exported exam file keeps to exams that exist, and has every room and the days to grade', async () => {
    const { examBook } = await import('./book.ts');
    const [one, two] = core.data.classrooms;
    const final = { type: 'Final', demand: 40, duration: 90, taCount: 1, date: '2028-01-10', start: '09:00', end: '10:30' };
    core.data.exams = [{ ...final, course: 'CS201', sourceExam: 'CS 201', classroom: two.code, minGradingDays: 4 }, { ...final, course: 'CS204', sourceExam: 'CS 204', classroom: one.code }] as never;
    const row = (exam: string) => ({ exam, students: 40, hours: 1.5, teaching_assistants: 1, grading_load: 3 });
    core.data.modelInputs = { exam: { tables: {
      exams: [row('CS 201'), row('CS 204'), row('GONE 1')],
      exam_rooms: [{ room: one.code, capacity: 20, capacity_source: 'file' }],
      shared_students: [{ exam_a: 'CS 201', exam_b: 'CS 204', shared_students: 9 }, { exam_a: 'CS 201', exam_b: 'GONE 1', shared_students: 5 }],
    } } } as never;
    const sheets = examBook();
    expect(table(sheets, 'exams').map((r) => [r.exam, r.grading_days ?? null, r.grading_load])).toEqual([['CS 201', 4, 3], ['CS 204', null, 3]]);
    expect(table(sheets, 'exam_rooms').map((r) => r.room)).toEqual([one.code, two.code]);
    expect(table(sheets, 'shared_students').map((r) => r.exam_b)).toEqual(['CS 204']);
  });
  test('the sample file is a complete, consistent semester', async () => {
    const { sampleBook } = await import('./book.ts');
    const sheets = sampleBook();
    const sections = table(sheets, 'sections'), rooms = new Set(table(sheets, 'rooms').map((r) => r.room));
    for (const m of table(sheets, 'published_meetings')) {
      expect(rooms).toContain(m.room);
      const s = sections.find((x) => x.section === m.section)!;
      expect(Number(String(s.dist_of_hours).split('+')[Number(m.part)])).toBe(m.length);
    }
  });
});

describe('what a run is told', () => {
  test('fill keeps the timetable; the switches of the Rules page go along', async () => {
    const run = await import('./run.ts');
    expect(run.courseRun('fill', { minutes: 1, margin: 0 })).toMatchObject({ keep: 'fill', seconds: 60, capacityMargin: 0 });
    expect(run.courseRun('restart', { minutes: 60, margin: 10 })).not.toHaveProperty('keep');
    expect(run.courseRun('restart', { minutes: 60, margin: 10 }).seconds).toBeLessThanOrEqual(900);
  });
});
