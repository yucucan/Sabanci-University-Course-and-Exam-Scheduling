import { clone, data, notify, setData, validate } from './app.ts';
import { checkpoint, validateTeachingPlacement, type Session } from './workspace.ts';
import { knownIssues } from './staff.ts';
import { addedErrors } from './placement.ts';
import type { Workspace } from '../../../shared/workspace';
import { issueDescription, issueTitle, type Issue } from '../issues.ts';
import { num, t } from '../i18n.ts';
import { ask } from './confirm.ts';
import { expose } from './expose.ts';

/** Runs `apply` at once, or after a yes when the change adds hard conflicts. */
function askAbout(added: Issue[], apply: () => void): boolean{
  if(!added.length){apply();return true;}
  const live=data;
  let applied=false;
  ask({ text: t(added.length===1?'notice.addsConflict':'notice.addsConflicts', { n: num(added.length), title: issueTitle(added[0].title), description: issueDescription(added[0]) })+'\n\n'+t('notice.saveAnyway'), action: 'notice.saveAnywayButton' },()=>{
    // The workspace may have been reloaded while the question was open.
    if(data!==live)return;
    apply();applied=true;
  });
  return applied;
}
/** For the edit window: tries the change on a copy first. With a new name every text about the record differs,
 *  so then only more conflicts than before count as new ones. */
function askFirst(change: () => void, apply: () => void, renamed: boolean): boolean{
  const before=knownIssues(),live=data;
  let added: Issue[]=[];
  setData(clone(live));
  try{
    change();
    const after=knownIssues(),hard=(list: Issue[])=>list.filter(i=>i.severity==='error').length;
    if(!renamed||hard(after)>hard(before))added=addedErrors(before,after);
  }finally{setData(live);}
  return askAbout(added,apply);
}
expose({ askFirst });

// A change on the timetable is applied only when the record stays valid (the server's schema check would
// otherwise refuse the shared save) and outside closed teaching hours; ask before adding other conflicts.
export function studioCommit(session: Pick<Session, 'kind' | 'courseIndex' | 'sessionIndex'>, mutate: (workspace: Workspace) => void, done: () => void): boolean{
  const kind=session.kind==='Lab'?'labs':'sections';
  const before=knownIssues();
  const live=data;
  let problem='',added: Issue[]=[];
  setData(clone(live));
  try{
    mutate(data);
    const record=data.courses[session.courseIndex]?.[kind]?.[session.sessionIndex];
    problem=record?(validate(record,kind,session.sessionIndex,session.courseIndex)||validateTeachingPlacement(record,kind)):t('notice.sessionGone');
    if(!problem){
      added=addedErrors(before,knownIssues());
      const closed=added.find(i=>i.title==='Meeting outside configured teaching hours');
      if(closed)problem=closed.description;
    }
  }finally{setData(live);}
  if(problem){notify(t('notice.notSaved', { problem }));return false;}
  const apply=()=>{checkpoint();mutate(data);done();};
  return askAbout(added,apply);
}
