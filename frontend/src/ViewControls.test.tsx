import { describe, expect, test, vi } from 'vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ViewControls from './ViewControls.tsx';

describe('ViewControls', () => {
  test('Filters and Sort open their panels; the count of active filters shows with Clear', async () => {
    const onClear = vi.fn();
    render(
      <ViewControls view={{}} active={2} onClear={onClear} sorts={[{ value: 'code', label: 'planning.roomCodeAZ' }]} sort="code" onSort={() => {}}>
        <input aria-label="Filter field" />
      </ViewControls>,
    );
    const filters = screen.getByRole('button', { name: /Filters · 2 active/ });
    expect(filters.getAttribute('aria-expanded')).toBe('false');
    await userEvent.click(filters);
    expect(filters.getAttribute('aria-expanded')).toBe('true');
    expect(screen.getByLabelText('Filter field')).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Clear filters' }));
    expect(onClear).toHaveBeenCalled();
  });

  test('Sort opens a list naming each order, filling its placeholders, and reports a choice', async () => {
    const onSort = vi.fn();
    render(
      <ViewControls
        view={{}}
        sorts={[
          { value: 'code', label: 'planning.roomCodeAZ' },
          { value: 'credits-desc', label: 'courses.columnOrder', params: { column: 'SU credit', order: 'descending' } },
        ]}
        sort="code"
        onSort={onSort}
      />,
    );
    expect(screen.queryByRole('combobox', { name: 'Sort by' })).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: /Sort/ }));
    const select = screen.getByRole('combobox', { name: 'Sort by' }) as HTMLSelectElement;
    expect([...select.options].map((o) => o.textContent)).toEqual(['Room code: A–Z', 'SU credit: descending']);
    fireEvent.change(select, { target: { value: 'credits-desc' } });
    expect(onSort).toHaveBeenCalledWith('credits-desc');
  });

  test('without filters it has no Filters button and no Clear', () => {
    render(<ViewControls view={{}} sorts={[{ value: 'code', label: 'planning.roomCodeAZ' }]} />);
    expect(screen.queryByRole('button', { name: /Filters/ })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Clear filters' })).toBeNull();
  });
});
