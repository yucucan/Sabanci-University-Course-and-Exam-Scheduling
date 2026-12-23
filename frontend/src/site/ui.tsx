import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { foldSearch } from '../core/app.ts';
import { coverOf, ebru, type Marbling } from './ebru.ts';
import { N, T } from './text.ts';
import type { SiteText } from '../i18n/site.tr.ts';

// The small parts every page is made of.
const Line = ({ size, d }: { size: number; d: string }) => (
  <svg width={size} height={size} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg>
);
export const Icon = {
  search: <svg width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true"><circle cx="7" cy="7" r="4.8" /><path d="m10.7 10.7 3.6 3.6" /></svg>,
  down: <Line size={10} d="m1.5 3.5 3.5 3.5 3.5-3.5" />,
  left: <Line size={12} d="M8 2 4 6l4 4" />,
  right: <Line size={12} d="m4 2 4 4-4 4" />,
  close: <Line size={12} d="m2.5 2.5 7 7m0-7-7 7" />,
};

export function Search({ value, onChange, label, autoFocus }: { value: string; onChange: (v: string) => void; label: string; autoFocus?: boolean }) {
  return (
    <div className="search">
      {Icon.search}
      <input type="search" value={value} placeholder={label} aria-label={label} autoFocus={autoFocus} onChange={(e) => onChange(e.target.value)} />
      {value && <button type="button" aria-label={T('Clear search')} onClick={() => onChange('')}>{Icon.close}</button>}
    </div>
  );
}

export interface Choice { value: string; label: string; note?: string; group?: string }

/** A filter: its first choice (no filter) names it, and a chosen one is marked. */
export function Pick({ label, value, onChange, choices }: { label: string; value: string; onChange: (v: string) => void; choices: Choice[] }) {
  return (
    <span className={'pick' + (value ? ' set' : '')}>
      <select value={value} aria-label={label} onChange={(e) => onChange(e.target.value)}>
        <option value="">{label}</option>
        {choices.map((c) => <option value={c.value} key={c.value}>{c.label}</option>)}
      </select>
    </span>
  );
}

export function Switch({ on, onChange, label, children, disabled }: { on: boolean; onChange: (on: boolean) => void; label?: string; children?: ReactNode; disabled?: boolean }) {
  return (
    <label className="switch">
      <input type="checkbox" role="switch" checked={on} disabled={disabled} aria-label={label} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

/** Scrolls a sideways row so that one of its parts is in the middle. */
export function centre(row: HTMLElement, part: HTMLElement) {
  const a = row.getBoundingClientRect(), b = part.getBoundingClientRect();
  row.scrollLeft += b.left - a.left - (a.width - b.width) / 2;
}
export function Segments<V extends string>({ value, onChange, choices, label }: { value: V | ''; onChange: (v: V) => void; choices: readonly (readonly [V, string])[]; label: string }) {
  const box = useRef<HTMLDivElement>(null);
  // On a narrow screen the row scrolls: the chosen one is brought into it.
  useEffect(() => {
    const el = box.current!, on = el.querySelector<HTMLElement>('[aria-pressed=true]');
    if (on) centre(el, on);
  }, [value]);
  return (
    <div ref={box} className="seg" role="group" aria-label={label}>
      {choices.map(([v, text]) => <button type="button" key={v} aria-pressed={v === value} onClick={() => onChange(v)}>{text}</button>)}
    </div>
  );
}

/** A list to choose from by typing. */
export function Combo({ value, onChange, choices, label, width, placeholder, search }: { search?: boolean; value: string; onChange: (v: string) => void; choices: Choice[]; label: string; width?: number; placeholder?: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [at, setAt] = useState(0);
  const id = useId();
  const list = useRef<HTMLDivElement>(null);
  const chosen = choices.find((c) => c.value === value);
  const found = useMemo(() => {
    if (!open) return [];
    const q = foldSearch(query.trim());
    const all = choices.filter((c) => !q || foldSearch(c.label + ' ' + (c.note || '')).includes(q));
    // What starts with the words typed comes first; a grouped list shows a few of each group.
    if (q) all.sort((a, b) => Number(foldSearch(b.label).startsWith(q)) - Number(foldSearch(a.label).startsWith(q)));
    if (!all[0]?.group) return all.slice(0, 200);
    const groups = new Map<string, Choice[]>();
    for (const c of all) groups.set(c.group!, [...(groups.get(c.group!) || []), c].slice(0, 6));
    return [...groups.values()].flat();
  }, [open, query, choices]);
  useLayoutEffect(() => {
    list.current?.querySelector('.at')?.scrollIntoView({ block: 'nearest' });
  }, [at, open]);
  const show = () => { setOpen(true); setQuery(''); setAt(Math.max(0, choices.findIndex((c) => c.value === value))); };
  const pick = (c: Choice) => { setOpen(false); onChange(c.value); };
  const key = (e: KeyboardEvent) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return show();
      setAt((i) => Math.max(0, Math.min(found.length - 1, i + (e.key === 'ArrowDown' ? 1 : -1))));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      if (found[at]) { pick(found[at]); if (search) (e.target as HTMLElement).blur(); }
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation();
      setOpen(false);
    }
  };
  return (
    <div className={search ? 'combo search' : 'combo'} style={width ? { width } : undefined}>
      {search && Icon.search}
      <input role="combobox" aria-label={label} aria-expanded={open} aria-controls={id} aria-activedescendant={open && found[at] ? id + at : undefined} autoComplete="off" value={open ? query : chosen?.label || value} placeholder={open ? chosen?.label || value || placeholder : placeholder || label}
        onFocus={show} onClick={() => !open && show()} onBlur={() => setOpen(false)} onKeyDown={key}
        onChange={(e) => { setOpen(true); setQuery(e.target.value); setAt(0); }} />
      {!search && Icon.down}
      {open && (
        <div className="options" role="listbox" id={id} aria-label={label} ref={list} onMouseDown={(e) => e.preventDefault()}>
          {found.map((c, i) => (
            <div key={c.value}>
              {c.group && c.group !== found[i - 1]?.group && <div className="group">{c.group}</div>}
              <div role="option" id={id + i} aria-selected={c.value === value} className={i === at ? 'at' : ''} onClick={() => pick(c)}><span>{c.label}</span>{c.note && <span className="muted">{c.note}</span>}</div>
            </div>
          ))}
          {!found.length && <div className="none">{T('Nothing found')}</div>}
        </div>
      )}
    </div>
  );
}

/** A button that opens a menu; choosing, Escape or a click elsewhere closes it. */
export function Menu({ button, className = 'plain', right, children, label }: { button: ReactNode; className?: string; right?: boolean; label?: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const shutAndReturn = () => { setOpen(false); box.current?.querySelector('button')?.focus(); };
  useEffect(() => {
    if (!open) return;
    const away = (e: Event) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    const shut = () => setOpen(false);
    document.addEventListener('pointerdown', away);
    document.addEventListener('focusin', away);
    window.addEventListener('hashchange', shut);
    return () => {
      document.removeEventListener('pointerdown', away);
      document.removeEventListener('focusin', away);
      window.removeEventListener('hashchange', shut);
    };
  }, [open]);
  return (
    <div className="drop-menu" ref={box} onKeyDown={(e) => { if (e.key === 'Escape' && open) shutAndReturn(); }}>
      <button type="button" className={className} aria-expanded={open} aria-label={label} onClick={() => setOpen(!open)}>{button}</button>
      {open && <div className={'pop' + (right ? ' right' : '')}>{children(shutAndReturn)}</div>}
    </div>
  );
}

export function Modal({ title, onClose, children, id }: { title: string; onClose: () => void; children: ReactNode; id?: string }) {
  const box = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // Before the page takes the dialog away: closing then gives the focus back to what opened it.
  useLayoutEffect(() => {
    const dialog = box.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog ref={box} id={id} aria-labelledby={heading} onCancel={(e) => { e.preventDefault(); onClose(); }}>
      <h1 id={heading}>{title}</h1>
      {children}
    </dialog>
  );
}

/** The panel at the right edge. It takes the focus; Escape closes it, and what opened it has the focus again. */
export function Side({ title, sub, onClose, children }: { title: ReactNode; sub?: ReactNode; onClose: () => void; children: ReactNode }) {
  const box = useRef<HTMLElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useLayoutEffect(() => {
    const panel = box.current!, opener = document.activeElement as HTMLElement | null;
    if (!panel.contains(opener)) panel.focus({ preventScroll: true });
    return () => { if (panel.contains(document.activeElement) && opener?.isConnected) opener.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => {
    const main = document.getElementById('main')!;
    main.classList.add('with-side');
    const key = (e: globalThis.KeyboardEvent) => { if (e.key === 'Escape' && !document.querySelector('dialog[open]')) close.current(); };
    document.addEventListener('keydown', key);
    return () => { main.classList.remove('with-side'); document.removeEventListener('keydown', key); };
  }, []);
  return (
    <aside className="side" ref={box} tabIndex={-1} aria-label={typeof title === 'string' ? title : undefined}>
      <div className="top"><h1>{title}</h1><button type="button" className="icon plain" aria-label={T('Close')} onClick={onClose}>{Icon.close}</button></div>
      <div className="sub">{sub}</div>
      {children}
    </aside>
  );
}

export const PAGE = 25;
/** The rows of the current page of a long list, and the buttons to turn pages. */
export function usePages<R>(rows: R[], reset: string): [R[], ReactNode] {
  const [at, setAt] = useState({ reset, page: 0 });
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const page = Math.min(at.reset === reset ? at.page : 0, pages - 1);
  const go = (next: number) => { setAt({ reset, page: next }); document.getElementById('top')?.scrollIntoView({ block: 'start' }); };
  return [
    rows.slice(page * PAGE, (page + 1) * PAGE),
    pages > 1 && (
      <nav className="pager" aria-label={T('Pages')}>
        <button type="button" className="icon" aria-label={T('Previous page')} disabled={!page} onClick={() => go(page - 1)}>{Icon.left}</button>
        <span>{T('{from}–{to} of {total}', { from: page * PAGE + 1, to: Math.min(rows.length, (page + 1) * PAGE), total: rows.length })}</span>
        <button type="button" className="icon" aria-label={T('Next page')} disabled={page === pages - 1} onClick={() => go(page + 1)}>{Icon.right}</button>
      </nav>
    ),
  ];
}

/** Column headings; those with a key sort the list. */
export type Column = { text: ReactNode; key?: string; right?: boolean; width?: number };
export function Head({ columns, sort, onSort }: { columns: Column[]; sort?: string; onSort?: (key: string) => void }) {
  return (
    <thead><tr>{columns.map((c, i) => (
      <th key={i} className={c.right ? 'r' : undefined} style={c.width ? { width: c.width } : undefined} aria-sort={c.key && sort?.replace('-', '') === c.key ? (sort.startsWith('-') ? 'descending' : 'ascending') : undefined}>
        {c.key && onSort ? <button type="button" className="sort" aria-pressed={sort?.replace('-', '') === c.key} onClick={() => onSort(sort === c.key ? '-' + c.key : c.key!)}>{c.text}{sort?.replace('-', '') === c.key ? (sort.startsWith('-') ? ' ↓' : ' ↑') : ''}</button> : c.text}
      </th>
    ))}</tr></thead>
  );
}
export const sorted = <R,>(rows: R[], sort: string, value: (row: R, key: string) => string | number): R[] => {
  const key = sort.replace('-', ''), way = sort.startsWith('-') ? -1 : 1;
  return [...rows].sort((a, b) => {
    const x = value(a, key), y = value(b, key);
    return way * (typeof x === 'number' && typeof y === 'number' ? x - y : String(x).localeCompare(String(y), 'tr', { numeric: true }));
  });
};

export const Bar = ({ value, max, width = 120, over }: { value: number; max: number; width?: number; over?: boolean }) => (
  <span className={'bar' + (over ? ' over' : '')} style={{ width }} aria-hidden="true"><span style={{ width: Math.min(100, (100 * value) / (max || 1)) + '%' }} /></span>
);

const drawn = new Map<string, ImageData>();
export function Cover({ id, name, width, height, options, className = 'cover' }: { id: string; name: string; width: number; height: number; options?: Marbling; className?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null), wide = options?.strip?.[1] ?? width;
  useEffect(() => {
    const context = canvas.current!.getContext('2d');
    if (!context) return;
    const { seed, palette } = coverOf(id, name);
    const key = [seed, palette[0], width, height, options?.strip].join();
    let gone = false;
    const known = drawn.get(key);
    if (known) context.putImageData(known, 0, 0);
    else void ebru(width, height, seed, palette, options).then((pixels) => {
      const image = new ImageData(pixels, wide, height);
      if (drawn.size < 30) drawn.set(key, image);
      if (!gone) context.putImageData(image, 0, 0);
    });
    return () => { gone = true; };
  }, [id, name, width, height]);
  return <canvas ref={canvas} width={wide} height={height} className={className} aria-hidden="true" />;
}
export const Thumb = ({ id, name }: { id: string; name: string }) => <Cover id={id} name={name} width={88} height={120} options={{ big: 40, small: 30, whirl: 5 }} />;

export const Empty = ({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) => (
  <div className="empty"><h2>{title}</h2>{children && <p>{children}</p>}{action}</div>
);
export const listed = (items: string[], show = 2): string =>
  items.length > show ? T('{list} and {n} more', { list: items.slice(0, show).join(', '), n: items.length - show }) : items.join(', ');
export const Found = ({ found, total, one, many }: { found: number; total: number; one: string; many: SiteText }) => (
  <span className="end">{found === total ? N(total, one, many) : T('{found} of {total}', { found, total })}</span>
);
