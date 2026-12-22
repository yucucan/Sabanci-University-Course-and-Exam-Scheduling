/* Classroom occupancy and room-fit prototype. No remote data or optimizer is used. */
import { days, main } from './app.ts';

import { allSessions, isScheduled, minutes } from './workspace.ts';
import type { Session } from './workspace.ts';

import { expose } from './expose.ts';






const dayCodes = () => days.map(day => day.toUpperCase());

const overlaps = (start: number | string, end: number | string, otherStart: number | string, otherEnd: number | string) => start < otherEnd && otherStart < end;


const sessionKey = (session: Pick<Session, 'courseIndex' | 'kind' | 'sessionIndex' | 'meetingIndex'>) => `${session.courseIndex}:${session.kind}:${session.sessionIndex}${session.meetingIndex?`:${session.meetingIndex}`:''}`;

function windowValid(start: string | undefined, end: string | undefined): boolean {
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(start ?? '') && /^([01]\d|2[0-3]):[0-5]\d$/.test(end ?? '') && start! < end!;
}



function scheduledSessions() { return allSessions().filter(isScheduled); }























function layoutEvents<T extends {start: string, end: string}>(sessions: T[]) {
  // Overlapping sessions receive separate columns so conflicts remain visible.
  const sorted = [...sessions].sort((a,b) => a.start.localeCompare(b.start) || a.end.localeCompare(b.end));
  const result: {session: T, lane: number, columns: number}[] = [];
  let group: T[] = [], groupEnd = -1;
  function flush() {
    const lanes: number[] = [];
    const placed = group.map(session => {
      let lane = lanes.findIndex(end => end <= minutes(session.start));
      if (lane < 0) lane = lanes.length;
      lanes[lane] = minutes(session.end);
      return {session, lane};
    });
    placed.forEach(item => result.push({...item, columns: lanes.length})); group = [];
  }
  for (const session of sorted) {
    if (minutes(session.start) >= groupEnd && group.length) flush();
    if (!group.length) groupEnd = -1;
    group.push(session); groupEnd = Math.max(groupEnd, minutes(session.end));
  }
  if (group.length) flush();
  return result;
}










document.addEventListener('click',event=>{
  if((event.target as Element | null)?.closest?.('.skip-link')){event.preventDefault();main.focus();return;}
});



export {
  dayCodes, overlaps, sessionKey, windowValid, scheduledSessions, layoutEvents,
};
// For the modules that load earlier (late.ts).
expose({ windowValid });
