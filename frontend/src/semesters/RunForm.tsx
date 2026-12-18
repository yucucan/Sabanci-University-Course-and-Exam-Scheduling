import { useState, type FormEvent } from 'react';

// What each engine reads from the run settings (prototype/run_job.py, prototype/team_model.py).
// The team model has its own academic block rule and no relaxation ladder; of the relaxations it
// reads only these three.
const TEAM_RELAXATIONS = new Set(['unlockFixedTimes', 'sameDayParts', 'ignoreUnavailability']);

const RELAXATIONS = [
  ['nonLectureStaff', 'TA-staffed labs, recitations & discussions', 'courses'],
  ['teamLectures', 'Allow published team-taught parallel lectures', 'courses'],
  ['unlockFixedTimes', 'Unlock fixed/frozen times if needed', 'courses'],
  ['sameDayParts', 'Allow split meetings on same day', 'courses'],
  ['hardRulesToSoft', 'Treat hard relationship & travel rules as soft', 'courses'],
  ['allowOverflow', 'Allow room capacity overflow', 'courses'],
  ['ignoreUnavailability', 'Override unavailable calendar slots as last resort', 'both'],
  ['examSoftConflicts', 'Exams: allow shared-student or >2/day group exceptions', 'exams'],
  ['examAllowOverflow', 'Exams: allow exam seat capacity overflow', 'exams'],
];

export default function RunForm({ onSubmit }: { onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [kind, setKind] = useState('courses');
  const [engine, setEngine] = useState('builtin');
  const [seconds, setSeconds] = useState('30');
  const team = kind === 'courses' && engine === 'team';
  const maxSeconds = team ? 900 : 120;

  function chooseEngine(value: string) {
    setEngine(value);
    // The team model solves a MIP: suggest a budget long enough for HiGHS to find a timetable.
    if (value === 'team' && Number(seconds) < 300) setSeconds('300');
    if (value !== 'team' && Number(seconds) > 120) setSeconds('30');
  }
  function chooseKind(value: string) {
    setKind(value);
    if (value === 'exams' && Number(seconds) > 120) setSeconds('30');
    if (value === 'courses' && engine === 'team' && Number(seconds) < 300) setSeconds('300');
  }
  const teamOff = (key: string) => team && !TEAM_RELAXATIONS.has(key);

  return (
    <form onSubmit={onSubmit}>
      <label>
        Schedule{' '}
        <select name="kind" value={kind} onChange={(e) => chooseKind(e.target.value)}>
          <option value="courses">Courses</option>
          <option value="exams">Exams</option>
        </select>
      </label>{' '}
      <label>
        Course scheduler{' '}
        <select
          name="engine"
          value={engine}
          disabled={kind !== 'courses'}
          onChange={(e) => chooseEngine(e.target.value)}
        >
          <option value="builtin">Built-in search (fast)</option>
          <option value="team">Team model · comet_sighted (Gurobi, or HiGHS without a licence)</option>
        </select>
      </label>{' '}
      <label>
        Search seconds{' '}
        <input
          name="seconds"
          type="number"
          min="1"
          max={maxSeconds}
          value={seconds}
          onChange={(e) => setSeconds(e.target.value)}
          required
        />
      </label>{' '}
      <label>
        Course seat margin (%) <input name="capacityMargin" type="number" min="0" max="100" defaultValue="0" />
      </label>{' '}
      <label>
        <input name="freezeTimes" type="checkbox" /> Freeze current course times
      </label>{' '}
      <label>
        <input name="repairMode" type="checkbox" disabled={team} /> Repair published schedule (minimal disruption)
      </label>{' '}
      <label>
        <input name="avoidTeaching" type="checkbox" defaultChecked /> Avoid teaching during exams
      </label>{' '}
      <label>
        <input name="reschedule" type="checkbox" /> Reallocate assigned exams
      </label>{' '}
      <label>
        <input name="fitAll" type="checkbox" disabled={team} /> Fit all sessions (find minimum constraint relaxations)
      </label>
      {team && (
        <p className="team-engine-note">
          The team model plans Monday to Friday with its own academic block rule and keeps published times
          (moving one costs the <code>moved</code> weight). Sections it cannot place keep the built-in search's
          time and room when that adds no clash; the run review lists the rest. It has no relaxation ladder, so
          Fit all and Repair are off; of the relaxations it reads only unlocking fixed times, split meetings on
          the same day and overriding unavailable slots. Without a full Gurobi licence it runs on HiGHS and may
          take up to about 1.6 times the seconds set.
        </p>
      )}
      <details>
        <summary>Constraint relaxations (to fit unplaced sessions)</summary>
        <div className="relax-controls">
          <label>
            Academic blocks{' '}
            <select name="rel_academicBlocks" disabled={team}>
              <option value="lectures_single">
                Team model rule (sections every block student must attend stay apart; each multi-section course
                keeps a free section)
              </option>
              <option value="strict">Stricter (every section, recitation &amp; lab apart)</option>
              <option value="soft">Soft (allow overlaps with penalty)</option>
            </select>
          </label>{' '}
          {RELAXATIONS.map(([key, label]) => (
            <span key={key}>
              <label>
                <input name={'rel_' + key} type="checkbox" disabled={teamOff(key)} /> {label}
              </label>{' '}
            </span>
          ))}
        </div>
      </details>
      <details>
        <summary>Scenario weights</summary>
        <label>
          Weight overrides (JSON) <textarea name="weights" rows={2} placeholder='{"unplaced":1000}' />
        </label>
        <p>
          Courses use unplaced, moved, room_change, empty_seats, morning_rec, instructor_pref, preferred_calendar,
          room_request, accessibility and soft_rule. The team model also uses faculty_hour, order, samecode,
          spread_lec and spread_other. Exams use unplaced, same_day, next_day, grading and room.
        </p>
      </details>{' '}
      <button className="primary">Generate preview</button>
    </form>
  );
}
