import { useState, type FormEvent } from 'react';
import { t, type MessageKey } from '../i18n.ts';

// What each engine reads from the run settings (prototype/run_job.py, prototype/team_model.py).
// The team model has its own academic block rule and no relaxation ladder; of the relaxations it
// reads only these three.
const TEAM_RELAXATIONS = new Set(['unlockFixedTimes', 'sameDayParts', 'ignoreUnavailability']);

const RELAXATIONS: [string, MessageKey, string][] = [
  ['nonLectureStaff', 'semesters.relaxNonLectureStaff', 'courses'],
  ['teamLectures', 'semesters.relaxTeamLectures', 'courses'],
  ['unlockFixedTimes', 'semesters.relaxUnlockFixedTimes', 'courses'],
  ['sameDayParts', 'semesters.relaxSameDayParts', 'courses'],
  ['hardRulesToSoft', 'semesters.relaxHardRulesToSoft', 'courses'],
  ['allowOverflow', 'semesters.relaxAllowOverflow', 'courses'],
  ['ignoreUnavailability', 'semesters.relaxIgnoreUnavailability', 'both'],
  ['examSoftConflicts', 'semesters.relaxExamSoftConflicts', 'exams'],
  ['examAllowOverflow', 'semesters.relaxExamAllowOverflow', 'exams'],
];

export default function RunForm({ onSubmit }: { onSubmit: (event: FormEvent<HTMLFormElement>) => void }) {
  const [kind, setKind] = useState('courses');
  const [engine, setEngine] = useState('builtin');
  const [seconds, setSeconds] = useState('30');
  const team = kind === 'courses' && engine === 'team';
  const maxSeconds = team ? 900 : 120;

  function chooseEngine(value: string) {
    setEngine(value);
    // The team model solves a MIP: suggest a budget long enough for Gurobi to find a timetable.
    if (value === 'team' && Number(seconds) < 300) setSeconds('300');
    if (value !== 'team' && Number(seconds) > 120) setSeconds('30');
  }
  function chooseKind(value: string) {
    setKind(value);
    if (value === 'exams' && Number(seconds) > 120) setSeconds('30');
    if (value === 'courses' && engine === 'team' && Number(seconds) < 300) setSeconds('300');
  }
  const teamOff = (key: string) => team && !TEAM_RELAXATIONS.has(key);

  // Fields the other schedule reads stay in the form, hidden, so a run is sent the same settings.
  const exams = kind === 'exams';

  return (
    <form className="run-form sem-form" onSubmit={onSubmit}>
      <div className="run-fields">
        <label>
          {t('semesters.schedule')}{' '}
          <select name="kind" value={kind} onChange={(e) => chooseKind(e.target.value)}>
            <option value="courses">{t('semesters.courses')}</option>
            <option value="exams">{t('semesters.exams')}</option>
          </select>
        </label>
        <label hidden={exams}>
          {t('semesters.courseScheduler')}{' '}
          <select name="engine" value={engine} disabled={exams} onChange={(e) => chooseEngine(e.target.value)}>
            <option value="builtin">{t('semesters.builtinSearch')}</option>
            <option value="team">{t('semesters.teamModelOption')}</option>
          </select>
        </label>
        <label>
          {t('semesters.searchSeconds')}{' '}
          <input name="seconds" type="number" min="1" max={maxSeconds} value={seconds} onChange={(e) => setSeconds(e.target.value)} required />
        </label>
        <label hidden={exams}>
          {t('semesters.courseSeatMargin')} <input name="capacityMargin" type="number" min="0" max="100" defaultValue="0" />
        </label>
      </div>
      {team && <p className="team-engine-note">{t('semesters.teamEngineNote')}</p>}
      <div className="run-options">
        <label className="sem-check" hidden={exams}>
          <input name="freezeTimes" type="checkbox" /> {t('semesters.freezeCourseTimes')}
        </label>
        <label className="sem-check" hidden={exams}>
          <input name="repairMode" type="checkbox" disabled={team} /> {t('semesters.repairPublished')}
        </label>
        <label className="sem-check" hidden={!team}>
          <input name="leaveOut" type="checkbox" disabled={!team} /> {t('semesters.leaveOut')}
        </label>
        <label className="sem-check" hidden={!exams}>
          <input name="avoidTeaching" type="checkbox" defaultChecked /> {t('semesters.avoidTeachingDuringExams')}
        </label>
        <label className="sem-check" hidden={!exams}>
          <input name="reschedule" type="checkbox" /> {t('semesters.reallocateExams')}
        </label>
        <label className="sem-check">
          <input name="fitAll" type="checkbox" disabled={team} /> {t('semesters.fitAllSessions')}
        </label>
      </div>
      <details className="relax-details">
        <summary>{t('semesters.constraintRelaxations')}</summary>
        <label className="run-blocks" hidden={exams}>
          {t('semesters.academicBlocks')}{' '}
          <select name="rel_academicBlocks" disabled={team}>
            <option value="lectures_single">{t('semesters.blocksTeamRule')}</option>
            <option value="strict">{t('semesters.blocksStrict')}</option>
            <option value="soft">{t('semesters.blocksSoft')}</option>
          </select>
        </label>
        <div className="relax-controls">
          {RELAXATIONS.map(([key, label, use]) => (
            <label key={key} hidden={use !== 'both' && use !== kind}>
              <input name={'rel_' + key} type="checkbox" disabled={teamOff(key)} /> {t(label)}
            </label>
          ))}
        </div>
      </details>
      <details className="relax-details">
        <summary>{t('semesters.scenarioWeights')}</summary>
        <label>
          {t('semesters.weightOverrides')} <textarea name="weights" rows={2} placeholder='{"unplaced":1000}' />
        </label>
        <p className="muted">{t('semesters.weightsHelp')}</p>
      </details>
      <div className="sem-actions">
        <button className="primary">{t('semesters.generatePreview')}</button>
      </div>
    </form>
  );
}
