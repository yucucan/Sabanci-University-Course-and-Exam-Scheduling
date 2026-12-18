import { describe, expect, test, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import RecordTable, { type RecordTableView } from './RecordTable.tsx';
import { setLang } from './i18n.ts';

const table = (over: Partial<RecordTableView> = {}): RecordTableView => ({
  key: 'classrooms',
  title: 'app.classrooms',
  columns: [
    { key: 'code', label: 'field.code' },
    { key: 'capacity', label: 'field.capacity' },
  ],
  total: 2,
  rows: [
    { index: 0, cells: ['FENS G032', '120'], links: ['#classrooms/edit/0', null as unknown as string] },
    { index: 1, cells: ['FASS 1099', '40'], links: null },
  ],
  query: '',
  sort: 'capacity-desc',
  ...over,
});

describe('RecordTable', () => {
  test('lists the rows, links linked cells and marks the sorted column', () => {
    render(<RecordTable view={{}} table={table()} onQuery={() => {}} onSort={() => {}} readOnly={false} />);
    const rows = within(screen.getByRole('table')).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(screen.getByRole('link', { name: 'FENS G032' }).getAttribute('href')).toBe('#classrooms/edit/0');
    expect(screen.getByRole('columnheader', { name: /Capacity/ }).getAttribute('aria-sort')).toBe('descending');
    expect(screen.getByRole('columnheader', { name: /Code/ }).getAttribute('aria-sort')).toBe('none');
  });

  test('search applies as you type; a heading sorts by its column', async () => {
    const onQuery = vi.fn(), onSort = vi.fn();
    render(<RecordTable view={{}} table={table()} onQuery={onQuery} onSort={onSort} readOnly={false} />);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search Classrooms' }), 'FE');
    expect(onQuery).toHaveBeenLastCalledWith('FE');
    await userEvent.click(screen.getByRole('button', { name: /Code/ }));
    expect(onSort).toHaveBeenCalledWith('code');
  });

  test('Add names the table and is off for a viewer; an empty list says why', () => {
    render(<RecordTable view={{}} table={table({ rows: [], total: 0 })} onQuery={() => {}} onSort={() => {}} readOnly />);
    expect((screen.getByRole('button', { name: '+ Add Classrooms' }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText('No records yet. Add the first one above.')).toBeTruthy();
  });

  test('a search with no matches says so', () => {
    render(<RecordTable view={{}} table={table({ rows: [], query: 'zzz' })} onQuery={() => {}} onSort={() => {}} readOnly={false} />);
    expect(screen.getByText('No records match this search.')).toBeTruthy();
  });

  test('draws its labels in Turkish', () => {
    setLang('tr');
    try {
      render(<RecordTable view={{}} table={table()} onQuery={() => {}} onSort={() => {}} readOnly={false} />);
      expect(screen.getByRole('searchbox').getAttribute('aria-label')).toContain('Derslikler');
    } finally {
      setLang('en');
    }
  });
});
