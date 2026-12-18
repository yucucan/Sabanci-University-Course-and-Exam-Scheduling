// General: the university's lists, each with search, column sorting and the record dialogs.
import { beforeAll, describe, expect, test } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { boot } from '../test/boot.ts';

let app: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => {
  app = await boot();
  app.route('general');
});

const table = (key: string) => document.querySelector<HTMLElement>(`.data-table[data-key="${key}"]`)!;
const firstColumn = (key: string) => [...table(key).querySelectorAll('tbody tr')].map((tr) => (tr as HTMLTableRowElement).cells[0].textContent);

describe('General', () => {
  test('ten lists, each with a search box and an Add button; the counts link to their pages', () => {
    expect(app.main.querySelectorAll('.data-table')).toHaveLength(10);
    for (const list of app.main.querySelectorAll<HTMLElement>('.data-table')) {
      expect(within(list).getByRole('searchbox')).toBeTruthy();
      expect(within(list).getByRole('button', { name: /^\+ Add/ })).toBeTruthy();
    }
    expect(app.main.querySelector('.stats a.stat[href="#classrooms"] strong')!.textContent).toBe(String(app.data.classrooms.length));
    expect(app.main.querySelector('.notice')!.textContent!.startsWith('Planning foundations.')).toBe(true);
  });

  test('search and column sorting', async () => {
    const all = firstColumn('buildings');
    const search = within(table('buildings')).getByRole('searchbox');
    await userEvent.type(search, all[1]!);
    expect(firstColumn('buildings')).toEqual([all[1]]);
    await userEvent.clear(search);
    const sortButton = () => within(table('buildings')).getByRole('button', { name: /Building name/ });
    await userEvent.click(sortButton());
    expect(firstColumn('buildings')).toEqual([...all].sort((a, b) => a!.localeCompare(b!, undefined, { numeric: true })));
    expect(sortButton().closest('th')!.getAttribute('aria-sort')).toBe('ascending');
    await userEvent.click(sortButton());
    expect(firstColumn('buildings')).toEqual([...all].sort((a, b) => b!.localeCompare(a!, undefined, { numeric: true })));
  });

  test('Add saves through the record dialog and Undo takes it back', async () => {
    await userEvent.click(within(table('faculties')).getByRole('button', { name: /^\+ Add/ }));
    const dialog = document.querySelector<HTMLDialogElement>('#editor')!;
    expect(dialog.open).toBe(true);
    fireEvent.change(within(dialog).getByLabelText('Faculty name'), { target: { value: 'Faculty of Testing' } });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Save changes' }));
    expect(firstColumn('faculties')).toContain('Faculty of Testing');
    expect(table('faculties').querySelector('.row-count')!.textContent).toBe(app.data.faculties.length + ' records');
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }));
    expect(firstColumn('faculties')).not.toContain('Faculty of Testing');
  });

  test('a list’s order is forgotten when the page is left', () => {
    app.route('rooms');
    app.route('general');
    expect(table('buildings').querySelector('th[aria-sort="descending"]')).toBeNull();
  });
});

test('there is no building score list, and teaching hours can fall on a weekend', () => {
  app.route('general');
  expect(document.querySelector('.data-table[data-key="buildingScores"]')).toBeNull();
  const days = app.options(app.schemas.timeStructure[0].options!);
  expect(days).toContain('Saturday');
  expect(days).toContain('Sunday');
});
