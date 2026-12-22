import type { CSSProperties, ReactNode } from 'react';
import { data, days } from '../core/app.ts';
import { layoutEvents } from '../core/occupancy.ts';
import { classTitle, clock, dayText, facultyKey, hoursText, weekHours, isScheduled, minutes, openStarts, sessionKey, timeText, weekDays, weekSlots, type FacultyKey, type Session } from './model.ts';
import { T } from './text.ts';

const TOP = 30;
interface Props {
  sessions: Session[];
  /** Whose unavailable hours are shown: a room or a person. */
  entity?: { availability?: Record<string, string> } | null;
  selected?: string;
  clashes?: Set<string>;
  onPick?: (s: Session) => void;
  right: (s: Session) => string;
  lines: (s: Session) => [string, string];
  /** Empty hours that can be chosen, as "MONDAY-520", and what choosing one does. */
  slots?: { free: (key: string) => boolean; kind: 'free' | 'mark'; label: string; onPick: (day: string, start: string) => void };
  hour?: number;
}

/** A week of classes, Monday to Friday, one column a day. */
export function Week({ sessions, entity, selected, clashes, onPick, right, lines, slots, hour = 57 }: Props) {
  const shown = weekDays(sessions), hours = weekSlots(sessions), from = hours[0], open = openStarts();
  const width = 100 / shown.length;
  const box = (day: number, start: number, end: number, lane = 0, lanes = 1): CSSProperties => ({
    left: `calc(${day * width + (width / lanes) * lane}% + ${lane ? 1 : 0}px)`,
    width: `calc(${width / lanes}% - ${lane === lanes - 1 ? 8 : 2}px)`,
    top: TOP + ((start - from) / 60) * hour + 2,
    height: Math.max(18, ((end - start + 10) / 60) * hour - 4),
  });
  /** Hours next to each other as one block. */
  const runs = (test: (at: number) => boolean) => {
    const list: [number, number][] = [];
    for (const at of hours) if (test(at)) {
      const run = list.at(-1);
      if (run && run[1] === at) run[1] = at + 60;
      else list.push([at, at + 60]);
    }
    return list;
  };
  const Block = onPick ? 'button' : 'div';
  return (
    <div className="scroll">
      <div className="week" style={{ height: TOP + hours.length * hour + 6 }}>
        {hours.map((at, i) => <div key={at}><div className="rule" style={{ top: TOP + i * hour }} /><div className="hour" style={{ top: TOP + i * hour + 1 }}>{clock(at)}</div></div>)}
        {shown.map((day, column) => {
          const upper = day.toUpperCase(), index = days.indexOf(day);
          const closed = (at: number) => open.size > 0 && !open.has(upper + '-' + at);
          const away = (at: number) => entity?.availability?.[`${index}-${Math.floor(at / 60)}`] === 'Unavailable';
          const list = sessions.filter((s) => isScheduled(s) && s.day === upper);
          return (
            <div key={day}>
              <div className="day" style={{ left: column * width + '%' }}>{dayText(day)}</div>
              {runs(closed).map(([a, b]) => <div className="shut" key={a} style={box(column, a, b - 10)}>{T('No classes')}</div>)}
              {runs((at) => away(at) && !closed(at)).map(([a, b]) => <div className="shut" key={'u' + a} style={box(column, a, b - 10)}>{T('Unavailable')}</div>)}
              {slots && hours.filter((at) => slots.free(upper + '-' + at)).map((at) => (
                <button type="button" key={'s' + at} className={'slot ' + slots.kind} style={box(column, at, at + 50)} aria-label={`${slots.label}: ${dayText(day)} ${clock(at)}`} onClick={() => slots.onPick(upper, clock(at))} />
              ))}
              {layoutEvents(list).map(({ session: s, lane, columns }: { session: Session; lane: number; columns: number }) => {
                const [one, two] = lines(s), key = sessionKey(s), colour = facultyKey(data.courses[s.courseIndex]);
                const long = minutes(s.end) - minutes(s.start) > 60;
                return (
                  <Block key={key} type={onPick ? 'button' : undefined} className={'cls' + (clashes?.has(key) ? ' clash' : '') + (s.fixedTime ? ' lock' : '')} aria-pressed={onPick ? key === selected : undefined}
                    title={[classTitle(s), timeText(s), one, two].filter(Boolean).join(', ')} onClick={onPick && (() => onPick(s))}
                    style={{ ...box(column, minutes(s.start), minutes(s.end), lane, columns), background: `var(--${colour})`, '--c': `var(--${colour})` } as CSSProperties}>
                    {columns < 3 && <span>{right(s)}</span>}<b>{s.course}</b>
                    {long ? <><div>{one}</div><div>{two}</div></> : <div>{[one, two].filter(Boolean).join(', ')}</div>}
                  </Block>
                );
              })}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const NAMES: [FacultyKey, () => string][] = [
  ['f', () => T('Engineering and natural sciences')], ['a', () => T('Arts and social sciences')], ['b', () => T('Management')], ['l', () => T('Languages')], ['n', () => T('Other')],
];
/** The colours of the classes shown. */
export function Key({ sessions }: { sessions: Session[] }) {
  const used = new Set(sessions.map((s) => facultyKey(data.courses[s.courseIndex])));
  return <div className="key">{NAMES.filter(([key]) => used.has(key)).map(([key, name]) => <span key={key}><i style={{ background: `var(--${key})` }} />{name()}</span>)}</div>;
}

/** A person's, room's or course's week at a glance, for a row of a list. */
export function Mini({ sessions, colour, off }: { sessions: Session[]; colour?: FacultyKey; off?: boolean }) {
  const placed = sessions.filter(isScheduled), shown = weekDays(placed), hours = weekSlots(), tall = 33 / Math.max(11, hours.length);
  return (
    <svg className="mini" width={shown.length * 17 - 2} height="33" role="img" aria-label={hoursText(weekHours(placed))}>
      {shown.map((_, i) => <rect className="bg" key={i} x={i * 17} width="15" height="33" rx="2.5" />)}
      {placed.map((s) => (
        <rect key={sessionKey(s)} x={shown.findIndex((d) => d.toUpperCase() === s.day) * 17} y={Math.max(0, ((minutes(s.start) - hours[0]) / 60) * tall)} width="15" height={Math.max(2, ((minutes(s.end) - minutes(s.start) + 10) / 60) * tall - 0.6)} rx="1"
          style={{ fill: off ? 'var(--edge)' : `var(--${colour || facultyKey(data.courses[s.courseIndex])}2)` }} />
      ))}
    </svg>
  );
}

/** How full something is, from pale to the deep green of the covers. The middle greens are left out:
 *  neither dark nor white text can be read on them. */
export const heat = (share: number): CSSProperties => {
  const t = Math.max(0, Math.min(1, share));
  const deep = t > 0.66, mix = deep ? 73 + ((t - 0.66) / 0.34) * 27 : (t / 0.66) * 50;
  return { background: `color-mix(in srgb, var(--heat1) ${Math.round(mix)}%, var(--heat0))`, color: deep ? 'var(--on-green)' : 'var(--ink)' };
};
/** One cell for every teaching hour of the week. */
export function Heat({ cell, onPick, picked, tall, label }: { cell: (day: string, start: string) => { share: number; text: ReactNode }; onPick: (day: string, start: string) => void; picked?: string; tall?: boolean; label: string }) {
  const shown = weekDays(), hours = weekSlots(), open = openStarts();
  return (
    <div className={'heat' + (tall ? ' tall' : '')} style={{ '--days': shown.length } as CSSProperties} role="group" aria-label={label}>
      <div />
      {shown.map((day) => <div className="d" key={day} data-short={dayText(day).slice(0, 3)}>{dayText(day)}</div>)}
      {hours.map((at) => [
        <div className="h" key={at}>{clock(at)}</div>,
        ...shown.map((day) => {
          const upper = day.toUpperCase(), key = upper + '-' + at;
          if (open.size && !open.has(key)) return <div className="shut" key={key}>{tall ? T('No classes') : ''}</div>;
          const { share, text } = cell(upper, clock(at));
          return <button type="button" key={key} style={heat(share)} aria-pressed={picked ? picked === key : undefined} aria-label={`${dayText(day)} ${clock(at)}: ${text}`} onClick={() => onPick(upper, clock(at))}>{text}</button>;
        }),
      ])}
    </div>
  );
}
