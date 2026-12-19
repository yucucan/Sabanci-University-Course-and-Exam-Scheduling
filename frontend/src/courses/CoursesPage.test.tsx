// The Courses list in the starting workspace (40 courses): search, filters, capacity range and order.
import { beforeAll, beforeEach, describe, expect, test } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { boot } from '../test/boot.ts';

let app: Awaited<ReturnType<typeof boot>>;
// Workspace modules run as they load, so they are imported once the page is booted.
let resetViewFilters: typeof import('../core/proposal.ts').resetViewFilters;
beforeAll(async () => {
  app = await boot();
  ({ resetViewFilters } = await import('../core/proposal.ts'));
});
beforeEach(() => {
  resetViewFilters('courses');
  app.route('courses');
});

const courseTable = () => document.querySelector<HTMLElement>('.data-table[data-key="courses"] table')!;
// The course rows (role queries over the whole table would be slow).
const rows = () => [...courseTable().querySelectorAll<HTMLTableRowElement>('tbody tr')];
const column = (name: RegExp) => within(courseTable()).getByRole('columnheader', { name });
// A field commits when it is left (a native change event), as the page expects.
const commit = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
// The Sort list, opening its panel if it is closed (it stays open while the page is shown).
const sortList = async () => {
  const button = screen.getByRole('button', { name: /Sort/ });
  if (button.getAttribute('aria-expanded') !== 'true') await userEvent.click(button);
  return screen.getByRole('combobox', { name: 'Sort by' }) as HTMLSelectElement;
};

describe('Courses', () => {
  test('shows every course until a filter applies', () => {
    expect(rows()).toHaveLength(40);
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });

  test('search narrows the list and the intake register as you type; Clear filters shows all again', async () => {
    await userEvent.type(screen.getByLabelText('Search courses'), 'CS202');
    expect(rows()).toHaveLength(1);
    expect(document.querySelectorAll('[data-intake-index]')).toHaveLength(1);
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(rows()).toHaveLength(40);
  });

  test('subject and capacity filters, and the Sort list', async () => {
    commit('Subject', 'IE');
    const subject = (column(/Department/) as HTMLTableCellElement).cellIndex;
    expect(rows().every((row) => row.cells[subject].textContent === 'IE')).toBe(true);
    commit('Subject', '');
    commit('Minimum capacity', '137');
    expect(rows()).toHaveLength(1);
    commit('Minimum capacity', '');
    fireEvent.change(await sortList(), { target: { value: 'capacity-desc' } });
    expect(rows()[0].cells[0].textContent).toBe('MATH101');
  });

  test('a capacity no course reaches says how to widen the search', () => {
    commit('Minimum capacity', '99999');
    expect(rows()).toHaveLength(0);
    expect(document.querySelector('#courses-empty')!.textContent).toBe('No courses match these filters. Clear a filter or broaden the capacity range.');
    expect(document.querySelector('.data-table[data-key="courses"] .row-count')!.textContent).toBe('0 of 40 courses');
  });

  test('a refused capacity is put back', () => {
    commit('Maximum capacity', '-3');
    expect((screen.getByLabelText('Maximum capacity') as HTMLInputElement).value).toBe('');
    commit('Minimum capacity', '50');
    commit('Maximum capacity', '10');
    expect((screen.getByLabelText('Maximum capacity') as HTMLInputElement).value).toBe('');
  });

  test('a column heading sorts ascending, then descending, and names its order in the Sort list', async () => {
    const titles = () => rows().map((row) => row.cells[1].firstChild!.textContent!);
    await userEvent.click(within(column(/Course title/)).getByRole('button'));
    expect(column(/Course title/).getAttribute('aria-sort')).toBe('ascending');
    expect(titles()).toEqual([...titles()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true, sensitivity: 'base' })));
    await userEvent.click(within(column(/Course title/)).getByRole('button'));
    expect(column(/Course title/).getAttribute('aria-sort')).toBe('descending');
    const sort = await sortList();
    expect(sort.value).toBe('name-desc');
    await userEvent.click(within(column(/SU credit/)).getByRole('button'));
    expect(sort.value).toBe('credits');
    expect(sort.selectedOptions[0].textContent).toBe('SU credit: ascending');
  });
});
