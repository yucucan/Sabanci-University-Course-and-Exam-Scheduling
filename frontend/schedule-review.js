'use strict';

const scheduleComparisonKey = STORAGE_KEY + '-schedule-comparison-v1';
let scheduleReview = null;
let scheduleComparison = null;
try { scheduleComparison = JSON.parse(localStorage.getItem(scheduleComparisonKey)); } catch (_) {}

function inspectWorkspace(workspace, inspect) {
  const current = data;
  data = workspace;
  try { return inspect(); } finally { data = current; }
}

function placement(session) {
  const {day, start, end, classroom} = session;
  return {day, start, end, classroom};
}

function placementText(session) {
  const time = isScheduled(session) ? `${session.day} ${session.start}–${session.end}` : 'Unscheduled';
  return `${time} · ${session.classroom || 'No room'}`;
}

function configuredBlocks(duration) {
  const blocks = [];
  const standard = usesSabanciBlocks();
  for (const day of days) {
    const slots = data.timeStructure.filter(s => s.day === day && (!standard || teachingBlockCount(s.start,s.end)===1)).sort((a, b) => a.start.localeCompare(b.start));
    for (let i = 0; i < slots.length; i++) {
      for (let j = i; j < Math.min(slots.length,i+3); j++) {
        if (j > i && minutes(slots[j].start) - minutes(slots[j - 1].end) !== 10) break;
        const span = minutes(slots[j].end) - minutes(slots[i].start);
        if (span === duration) blocks.push({day:day.toUpperCase(), start:slots[i].start, end:slots[j].end});
        if (span >= duration) break;
      }
    }
  }
  return blocks;
}

function unplacedPatternParts(session) {
  const pattern=session.kind==='Lab'?session.pattern:(session.pattern||data.courses[session.courseIndex]?.patterns);
  for(const alternative of String(pattern||'').split(',')){
    const parts=alternative.trim().split('+');
    if(parts.every(part=>/^[0-3]$/.test(part.trim()))){
      const nums=parts.map(Number).filter(Boolean);
      if(nums.length)return nums.map(n=>n*60-10);
    }
  }
  return [110];
}

function unplacedMeetingDuration(session) {
  if (session.blocks && Number.isInteger(session.blocks) && session.blocks >= 1 && session.blocks <= 3) {
    return session.blocks * 60 - 10;
  }
  return unplacedPatternParts(session)[0] || 110;
}

function issueIdentity(issue) {
  return JSON.stringify([issue.courseIndex, issue.title, issue.description]);
}

const RELAXABLE_TITLES = {
  softRulesAndCohorts: ['Academic block violation:', 'Rule violation:', 'Sequence rule violation:', 'Student cohort clash', 'Linked lecture overlap'],
  relaxTravelAndGap: ['Unreachable consecutive buildings', 'Classroom turnaround gap violation'],
  allowRoomOverflow: ['Room capacity overflow'],
  ignoreUnavailability: ['Classroom unavailable', 'Instructor unavailable', 'Assistant unavailable']
};

const RELAX_OPTION_LABELS = {
  splitOversizedSections: 'Split oversized sections into parallel sections (preserve room capacity)',
  unlockFixedTimes: 'Unlock fixed/frozen times when needed',
  softRulesAndCohorts: 'Relax hard academic-block, cohort & sequence rules to soft',
  relaxTravelAndGap: 'Relax inter-building travel & room turnaround gaps',
  allowRoomOverflow: 'Allow room capacity overflow in largest classroom',
  ignoreUnavailability: 'Allow overriding staff/room unavailable windows'
};

function isIssueRelaxed(issue, relax = {}) {
  if (issue.severity !== 'error') return true;
  for (const [flag, prefixes] of Object.entries(RELAXABLE_TITLES)) {
    if (relax[flag] && prefixes.some(prefix => issue.title.startsWith(prefix))) return true;
  }
  return false;
}

function buildFastPlacementIndex(sessions) {
  const scheduled = sessions.filter(isScheduled);
  const byDay = new Map();
  const roomByCode = new Map(data.classrooms.map(r => [r.code, r]));
  const instructorByName = new Map(data.instructors.map(p => [p.name + ' ' + p.surname, p]));
  const cohortsByCourse = data.courses.map(c =>
    (c.distributions || []).filter(d => d.percentage >= 50).map(d => `${d.department}:${d.term}`)
  );
  const blocksByCourse = new Map();
  for (const row of data.modelInputs?.course?.tables?.academic_blocks || []) {
    if (!blocksByCourse.has(row.course)) blocksByCourse.set(row.course, new Set());
    blocksByCourse.get(row.course).add(row.block);
  }
  for (const s of scheduled) {
    if (!byDay.has(s.day)) byDay.set(s.day, []);
    byDay.get(s.day).push({
      ...s,
      key: sessionKey(s),
      startMin: minutes(s.start),
      endMin: minutes(s.end),
      cohorts: cohortsByCourse[s.courseIndex] || [],
      blocks: blocksByCourse.get(s.course) || new Set()
    });
  }
  const hardStdRules = (data.standardRules || [])
    .filter(r => r.enforcement !== 'Soft')
    .map(r => ({...r, tokens: r.elements.split(',').map(v => v.trim()).filter(Boolean)}));
  const hardOrdRules = (data.orderRules || [])
    .filter(r => r.enforcement !== 'Soft')
    .map(r => ({
      ...r,
      beforeTokens: r.before.split(',').map(v => v.trim()).filter(Boolean),
      afterTokens: r.after.split(',').map(v => v.trim()).filter(Boolean)
    }));
  const dayOrder = new Map(days.map((d, idx) => [d.toUpperCase(), idx]));
  return {scheduled, byDay, roomByCode, instructorByName, cohortsByCourse, blocksByCourse, hardStdRules, hardOrdRules, dayOrder};
}

function probeSessionSlotFast(s, slot, availRooms, idx) {
  const selfKey = sessionKey(s);
  const startMin = minutes(slot.start), endMin = minutes(slot.end);
  const sameDay = (idx.byDay.get(slot.day) || []).filter(o => o.key !== selfKey);
  const selfCohorts = idx.cohortsByCourse[s.courseIndex] || [];
  const selfBlocks = idx.blocksByCourse.get(s.course) || new Set();
  const sPol = s.staffPolicy || 'Check Conflicts';

  for (const o of sameDay) {
    if (startMin < o.endMin && o.startMin < endMin) {
      const oPol = o.staffPolicy || 'Check Conflicts';
      const skipLead = sPol === 'Coordinator Only' || oPol === 'Coordinator Only' || (s.course === o.course && sPol === 'Team-Taught Pool' && oPol === 'Team-Taught Pool');
      if (s.instructor && o.instructor === s.instructor && !skipLead) {
        return {freeRooms: [], rule: 'Instructor overlap', detail: `${s.name} and ${o.name} overlap for ${s.instructor}.`};
      }
      if (o.courseIndex === s.courseIndex && (
        (s.kind === 'Section' && o.kind === 'Lab' && o.linkedSection === s.name) ||
        (o.kind === 'Section' && s.kind === 'Lab' && s.linkedSection === o.name)
      )) {
        return {freeRooms: [], rule: 'Linked lecture overlap', detail: `${s.name} and ${o.name} overlap on ${slot.day}.`};
      }
      if (o.courseIndex !== s.courseIndex) {
        for (const blk of selfBlocks) {
          if (o.blocks.has(blk)) {
            if (!blockPairConflict(workbookBlockPolicy(blk), s, o)) continue;
            return {freeRooms: [], rule: `Academic block violation: ${blk}`, detail: `${s.name} overlaps ${o.name} in ${blk}.`};
          }
        }
        if (selfCohorts.length && selfCohorts.some(ch => o.cohorts.includes(ch))) {
          return {freeRooms: [], rule: 'Student cohort clash (same department & term)', detail: `${s.name} overlaps ${o.name} on ${slot.day}.`};
        }
      }
    }
  }

  for (const rule of idx.hardStdRules) {
    if (!rule.tokens.includes(s.course) && !rule.tokens.includes(s.name)) continue;
    const bp = rule.blockPolicy || 'All-Pairs';
    for (const o of idx.scheduled) {
      if (o.key === selfKey) continue;
      if (!rule.tokens.some(t => (t === s.course || t === s.name) && rule.tokens.some(ot => ot !== t && (ot === o.course || ot === o.name)))) continue;
      if (rule.type === 'Different Time' && bp === 'Lectures Only' && (s.kind !== 'Section' || o.kind !== 'Section')) continue;
      if (rule.type === 'Different Time' && bp === 'Multi-Section Choice') continue;
      const ov = slot.day === o.day && startMin < minutes(o.end) && minutes(o.start) < endMin;
      if (
        (rule.type === 'Same Time' && (slot.day !== o.day || slot.start !== o.start)) ||
        (rule.type === 'Same Day' && slot.day !== o.day) ||
        (rule.type === 'Different Day' && slot.day === o.day) ||
        (rule.type === 'Different Time' && ov)
      ) {
        return {freeRooms: [], rule: `Rule violation: ${rule.name}`, detail: `${s.name} conflicts with ${o.name} (${rule.type}).`};
      }
    }
  }

  const slotDayIdx = idx.dayOrder.get(slot.day) ?? 0;
  for (const rule of idx.hardOrdRules) {
    const isBefore = rule.beforeTokens.includes(s.course) || rule.beforeTokens.includes(s.name);
    const isAfter = rule.afterTokens.includes(s.course) || rule.afterTokens.includes(s.name);
    if (!isBefore && !isAfter) continue;
    for (const o of idx.scheduled) {
      if (o.key === selfKey) continue;
      const oDayIdx = idx.dayOrder.get(o.day) ?? 0;
      if (isBefore && (rule.afterTokens.includes(o.course) || rule.afterTokens.includes(o.name))) {
        if (slotDayIdx > oDayIdx || (slotDayIdx === oDayIdx && endMin > minutes(o.start))) {
          return {freeRooms: [], rule: `Sequence rule violation: ${rule.name}`, detail: `${s.name} must finish before ${o.name}.`};
        }
      }
      if (isAfter && (rule.beforeTokens.includes(o.course) || rule.beforeTokens.includes(o.name))) {
        if (oDayIdx > slotDayIdx || (oDayIdx === slotDayIdx && minutes(o.end) > startMin)) {
          return {freeRooms: [], rule: `Sequence rule violation: ${rule.name}`, detail: `${o.name} must finish before ${s.name}.`};
        }
      }
    }
  }

  const freeRooms = [];
  let firstRoomRule = '', firstRoomDetail = '';
  for (const rm of availRooms) {
    let blocked = false;
    for (const o of sameDay) {
      if (o.classroom === rm.code) {
        if (startMin < o.endMin && o.startMin < endMin) {
          blocked = true;
          if (!firstRoomRule) { firstRoomRule = 'Classroom overlap'; firstRoomDetail = `${rm.code} occupied by ${o.name}.`; }
          break;
        }
        const gapMin = endMin <= o.startMin ? o.startMin - endMin : startMin - o.endMin;
        if (gapMin < (rm.gap || 0)) {
          blocked = true;
          if (!firstRoomRule) { firstRoomRule = 'Classroom turnaround gap violation'; firstRoomDetail = `${rm.code} needs ${rm.gap} min gap with ${o.name}.`; }
          break;
        }
      }
      if (s.instructor && o.instructor === s.instructor && !(startMin < o.endMin && o.startMin < endMin)) {
        const oRoom = idx.roomByCode.get(o.classroom);
        const travelReq = minTravelMinutes(rm, oRoom);
        const gapMin = endMin <= o.startMin ? o.startMin - endMin : startMin - o.endMin;
        if (travelReq > 0 && gapMin < travelReq) {
          blocked = true;
          if (!firstRoomRule) { firstRoomRule = 'Unreachable consecutive buildings (travel time)'; firstRoomDetail = `${s.instructor} needs ${travelReq} min travel to/from ${o.name}.`; }
          break;
        }
      }
    }
    if (!blocked) freeRooms.push(rm);
  }
  return {freeRooms, rule: firstRoomRule || 'Competing placement', detail: firstRoomDetail || 'All eligible rooms occupied.'};
}

function diagnoseWorkspaceFit(targetWorkspace = data) {
  return inspectWorkspace(targetWorkspace, () => {
    const sessions = allSessions();
    const issues = scheduleIssues();
    const hardIssues = issues.filter(i => i.severity === 'error');
    const unplaced = sessions.filter(s => !isScheduled(s));
    const problemRows = [];
    const byDuration = new Map();
    const fastIdx = buildFastPlacementIndex(sessions);
    const dayUpperList = days.map(d => d.toUpperCase());

    const issuesByCourse = new Map();
    for (const i of hardIssues) {
      if (!issuesByCourse.has(i.courseIndex)) issuesByCourse.set(i.courseIndex, []);
      issuesByCourse.get(i.courseIndex).push(i);
    }
    const sessionsByCourse = new Map();
    for (const s of sessions) {
      if (!sessionsByCourse.has(s.courseIndex)) sessionsByCourse.set(s.courseIndex, []);
      sessionsByCourse.get(s.courseIndex).push(s);
    }

    const matchedIssues = new Set();
    for (const s of sessions) {
      const sScheduled = isScheduled(s);
      const cIssues = issuesByCourse.get(s.courseIndex) || [];
      const courseSessions = sessionsByCourse.get(s.courseIndex) || [];
      const sessionErrors = cIssues.filter(i => {
        if (i.description.includes(s.name)) return true;
        return !courseSessions.some(o => i.description.includes(o.name)) && courseSessions[0]?.name === s.name;
      });
      sessionErrors.forEach(e => matchedIssues.add(issueIdentity(e)));
      if (sScheduled && !sessionErrors.length) continue;

      const problemText = !sScheduled
        ? `Unplaced (${s.demand} students)`
        : sessionErrors.map(e => e.title).join('; ');

      const instructor = fastIdx.instructorByName.get(s.instructor);
      if (!instructor) {
        problemRows.push({
          session: sessionLabel(s),
          course: s.course,
          problem: problemText,
          wayToFit: 'Assign a valid instructor on this section under Courses.'
        });
        continue;
      }
      if (!data.classrooms.length) {
        problemRows.push({
          session: sessionLabel(s),
          course: s.course,
          problem: problemText,
          wayToFit: 'Add at least one classroom under Classrooms or General.'
        });
        continue;
      }

      const duration = sScheduled ? minutes(s.end) - minutes(s.start) : unplacedMeetingDuration(s);
      if (!byDuration.has(duration)) byDuration.set(duration, configuredBlocks(duration));
      const allBlocks = byDuration.get(duration);
      if (!allBlocks.length) {
        problemRows.push({
          session: sessionLabel(s),
          course: s.course,
          problem: problemText,
          wayToFit: `Add contiguous teaching slots totaling ${duration} min in General.`
        });
        continue;
      }

      const course = data.courses[s.courseIndex];
      const req = sessionRoomRequirement(s.kind, s, course);
      const reqType = data.classroomTypes.some(t => t.name === req) ? req : '';
      const strictRooms = data.classrooms.filter(r => r.capacity >= s.demand && (!reqType || r.type === reqType));
      const maxCap = Math.max(0, ...data.classrooms.filter(r => !reqType || r.type === reqType).map(r => r.capacity), ...data.classrooms.map(r => r.capacity));

      const cleanOptions = [];
      const blockedReasons = new Set();
      const candidateSlots = s.fixedTime && sScheduled ? [{day: s.day, start: s.start, end: s.end}] : allBlocks;

      if (strictRooms.length && problemRows.length < 40) {
        for (const slot of candidateSlots) {
          const dIdx = dayUpperList.indexOf(slot.day);
          if (unavailableHours(instructor, dIdx, slot.start, slot.end).length) {
            blockedReasons.add('Instructor unavailable');
            continue;
          }
          const availRooms = strictRooms.filter(rm => !unavailableHours(rm, dIdx, slot.start, slot.end).length);
          if (!availRooms.length) {
            blockedReasons.add('Classroom unavailable');
            continue;
          }
          const res = probeSessionSlotFast(s, slot, availRooms, fastIdx);
          if (res.freeRooms.length) {
            const rm = res.freeRooms[0];
            cleanOptions.push(`${slot.day} ${slot.start}–${slot.end} · ${rm.code} (${rm.capacity} seats)`);
            if (cleanOptions.length >= 2) break;
          } else if (res.rule) {
            blockedReasons.add(res.rule);
          }
        }
      }

      let wayToFit = '';
      if (cleanOptions.length) {
        wayToFit = 'Fits without changing rules: ' + cleanOptions.join(' or ');
      } else if (!strictRooms.length) {
        wayToFit = `Capacity/type shortfall (needs ${s.demand} seats${reqType ? ', ' + reqType : ''}; largest room has ${maxCap}). Enable "Allow room capacity overflow" or split the section.`;
      } else if (s.fixedTime) {
        wayToFit = 'Locked by Fixed time. Unlock Fixed time (or use "Fit all sessions") so it can move to an open block.';
      } else if ([...blockedReasons].some(t => t.includes('Academic block') || t.includes('Rule violation') || t.includes('Sequence rule') || t.includes('Student cohort'))) {
        wayToFit = `Blocked by ${[...blockedReasons].slice(0, 2).join(', ')}. Relax hard relationship/cohort rules to Soft or use "Fit all sessions".`;
      } else if ([...blockedReasons].some(t => t.includes('unavailable'))) {
        wayToFit = 'Blocked by staff or classroom Unavailable windows. Open calendar slots or allow unavailability override.';
      } else if ([...blockedReasons].some(t => t.includes('travel') || t.includes('turnaround'))) {
        wayToFit = 'Blocked by inter-building travel or room turnaround gap. Relax travel/turnaround or adjust rooms.';
      } else {
        wayToFit = 'Competing sessions occupy eligible slots/rooms. Run "Fit all sessions" to jointly reassign and relax blocking constraints.';
      }

      problemRows.push({
        session: sessionLabel(s),
        course: s.course,
        problem: problemText,
        wayToFit
      });
    }

    for (const issue of hardIssues) {
      if (matchedIssues.has(issueIdentity(issue))) continue;
      const courseCode = data.courses[issue.courseIndex]?.code || 'Workspace';
      problemRows.push({
        session: courseCode,
        course: courseCode,
        problem: issue.title,
        wayToFit: isIssueRelaxed(issue, {softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true, ignoreUnavailability: true})
          ? 'Use "Fit all sessions" or relax the blocking constraint in Schedule review.'
          : issue.description
      });
    }

    const ways = [];
    if (problemRows.some(r => r.wayToFit.startsWith('Fits without changing rules'))) {
      ways.push('Generate a candidate schedule in Schedule review to assign sessions that already have open time and room slots.');
    }
    if (problemRows.some(r => r.wayToFit.includes('Fixed time'))) {
      ways.push('Unlock Fixed time on conflicting sessions (or enable "Unlock fixed times if needed") so locked meetings can shift.');
    }
    if (problemRows.some(r => r.wayToFit.includes('Capacity/type shortfall'))) {
      ways.push('Enable "Allow room capacity overflow" to seat large sections in the largest available classroom, or split high-demand sections.');
    }
    if (problemRows.some(r => r.wayToFit.includes('Soft'))) {
      ways.push('Enable "Relax hard academic-block, cohort & sequence rules to soft" (or convert individual rules under Rules).');
    }
    if (problemRows.length) {
      ways.push('Use "Fit all sessions (find constraint changes)" in Schedule review to preview the minimum constraint relaxations before Apply.');
    }

    return {
      unplacedCount: unplaced.length,
      errorCount: hardIssues.length,
      problemRows,
      waysToFitAll: ways,
      summary: problemRows.length
        ? `${unplaced.length} unplaced session(s) and ${hardIssues.length} hard conflict(s) detected.`
        : 'All active sessions are placed with zero hard schedule errors.'
    };
  });
}

let inspectedWorkspaceSession = '';
let fitWaysComparison = null;

function computeFitWaysComparison(stage = scheduleSettings.stage, seatWeight = scheduleSettings.seatWeight) {
  const inHash = workspaceInputHash(data);
  const strategies = [
    {id: 'strict', title: 'Reassign open times & rooms only (strict rules)', relax: null},
    {id: 'split', title: 'Split oversized sections into parallel sections (strict rules)', relax: {splitOversizedSections: true}},
    {id: 'unlock_soft', title: 'Unlock fixed times & convert blocking Hard rules to Soft', relax: {unlockFixedTimes: true, softRulesAndCohorts: true}},
    {id: 'split_unlock_travel', title: 'Split oversized + unlock fixed + soften rules & travel gaps', relax: {splitOversizedSections: true, unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true}},
    {id: 'all_relax', title: 'Allow room capacity overflow & unavailability overrides (last resort)', relax: {unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true, ignoreUnavailability: true}}
  ];
  const options = strategies.map(item => {
    const effStage = stage === 'postreg' && item.relax ? 'initial' : stage;
    const rev = buildScheduleReview(effStage, seatWeight, item.relax);
    const unrelaxedHard = rev.issues.filter(i => i.severity === 'error' && !isIssueRelaxed(i, item.relax || {})).length;
    return {
      ...item,
      review: rev,
      placed: rev.after.scheduledCount,
      total: rev.after.totalSessions,
      unplaced: rev.after.unplacedSessions,
      unrelaxedHard,
      totalHard: rev.issues.filter(i => i.severity === 'error').length,
      moves: rev.changes.length,
      ruleChanges: rev.constraintChanges.length
    };
  });
  fitWaysComparison = {inputHash: inHash, options};
  return fitWaysComparison;
}

function renderFitWaysComparisonBlock() {
  const curHash = workspaceInputHash(data);
  const freshWays = fitWaysComparison && fitWaysComparison.inputHash === curHash ? fitWaysComparison : null;
  if (!freshWays) {
    return `<div class="ways-finder"><p><button type="button" data-compare-fit-ways>Compare all ways to fit sessions &amp; relax constraints</button></p></div>`;
  }
  return `<div class="ways-finder"><h3>Compared ways to fit sessions (input hash ${esc(curHash)})</h3>
    <div class="table-wrap"><table class="ways-comparison-table"><thead><tr><th>Possible way / constraint change</th><th>Placed</th><th>Unplaced</th><th>Unrelaxed errors</th><th>Changes</th><th>Action</th></tr></thead><tbody>
      ${freshWays.options.map((opt, idx) => `<tr>
        <td><strong>${esc(opt.title)}</strong></td>
        <td>${opt.placed} / ${opt.total}${opt.unplaced === 0 && opt.unrelaxedHard === 0 ? ' <span class="tag">Fits all</span>' : ''}</td>
        <td>${opt.unplaced}</td>
        <td>${opt.unrelaxedHard}</td>
        <td>${opt.moves} move(s) · ${opt.ruleChanges} rule/split change(s)</td>
        <td><button type="button" data-preview-fit-way="${idx}">Preview way →</button></td>
      </tr>`).join('')}
    </tbody></table></div></div>`;
}

// Room type a session needs. A lab keeps the type of its current room; an unplaced lab
// takes the type used by the other labs of the same course, so it is not moved into a
// lecture room just because its room was cleared.
function sessionRoomRequirement(kind, record, course, classrooms = data.classrooms) {
  if (kind !== 'Lab') return course?.classRequirements;
  const typeOf = code => code ? classrooms.find(r => r.code === code)?.type : undefined;
  const own = typeOf(record?.classroom);
  if (own) return own;
  for (const lab of course?.labs || []) {
    const t = typeOf(lab.classroom) || (lab.additionalMeetings || []).map(m => typeOf(m.classroom)).find(Boolean);
    if (t) return t;
  }
  return '';
}

function workspaceInputHash(targetWorkspace = data) {
  const clearMeeting = m => m.fixedTime ? m : {...m, day: '', start: '', end: '', classroom: ''};
  const normalizePlacement = s => {
    const base = clearMeeting(s);
    return s.additionalMeetings ? {...base, additionalMeetings: s.additionalMeetings.map(clearMeeting)} : base;
  };
  const coursesNorm = (targetWorkspace.courses || []).map(c => ({
    ...c,
    sections: (c.sections || []).map(normalizePlacement),
    labs: (c.labs || []).map(normalizePlacement)
  }));
  const raw = JSON.stringify({
    courses: coursesNorm,
    instructors: targetWorkspace.instructors,
    classrooms: targetWorkspace.classrooms,
    classroomTypes: targetWorkspace.classroomTypes,
    timeStructure: targetWorkspace.timeStructure,
    standardRules: targetWorkspace.standardRules,
    orderRules: targetWorkspace.orderRules,
    buildingTravel: targetWorkspace.buildingTravel,
    campusTravel: targetWorkspace.campusTravel,
    campusBuildingTravel: targetWorkspace.campusBuildingTravel,
    modelInputs: targetWorkspace.modelInputs || null
  });
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + (i & 255)), 0x85ebca6b) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

function inspectWorkspaceSection(sectionLabelTarget, targetWorkspace = data) {
  return inspectWorkspace(targetWorkspace, () => {
    const inHash = workspaceInputHash(data);
    const sessions = allSessions();
    const s = sessions.find(item => sessionLabel(item) === sectionLabelTarget || item.name === sectionLabelTarget);
    if (!s) return null;
    const sScheduled = isScheduled(s);
    const course = data.courses[s.courseIndex];
    const instructor = data.instructors.find(p => p.name + ' ' + p.surname === s.instructor);
    const nonLecCount = sessions.filter(o => o.kind === 'Lab' && o.instructor && o.instructor === s.instructor).length;
    const req = sessionRoomRequirement(s.kind, s, course);
    const reqType = data.classroomTypes.some(t => t.name === req) ? req : '';
    const typeRooms = data.classrooms.filter(r => !reqType || r.type === reqType);
    const strictRooms = typeRooms.filter(r => r.capacity >= s.demand).sort((a, b) => a.capacity - b.capacity);
    const maxCap = Math.max(0, ...typeRooms.map(r => r.capacity), ...data.classrooms.map(r => r.capacity));
    const duration = sScheduled ? minutes(s.end) - minutes(s.start) : unplacedMeetingDuration(s);
    const allBlocks = configuredBlocks(duration);
    const dayUpperList = days.map(d => d.toUpperCase());

    const candidateWindows = [];
    const byRule = {};
    let selfValidWindows = 0;
    let openWindows = 0;

    const fastIdx = buildFastPlacementIndex(sessions);
    for (const slot of allBlocks) {
      const winLabel = `${slot.day} ${slot.start}–${slot.end}`;
      const dIdx = dayUpperList.indexOf(slot.day);
      if (!instructor) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Missing instructor', detail: 'Assign a valid instructor under Courses.'});
      } else if (!typeRooms.length) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'No matching room type', detail: `Requires ${reqType}; 0 matching rooms exist.`});
      } else if (!strictRooms.length) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Room capacity shortfall', detail: `Needs ${s.demand} seats; largest matching room holds ${maxCap}.`});
      } else if (s.fixedTime && sScheduled && (slot.day !== s.day || slot.start !== s.start || slot.end !== s.end)) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Fixed time lock', detail: `Locked to ${s.day} ${s.start}–${s.end}.`});
      } else if (unavailableHours(instructor, dIdx, slot.start, slot.end).length) {
        candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Instructor unavailable', detail: `${s.instructor} is marked Unavailable.`});
      } else {
        const availRooms = strictRooms.filter(rm => !unavailableHours(rm, dIdx, slot.start, slot.end).length);
        if (!availRooms.length) {
          candidateWindows.push({window: winLabel, status: 'self_eliminated', rule: 'Classrooms unavailable', detail: 'All capacity-eligible rooms are marked Unavailable.'});
        } else {
          selfValidWindows++;
          const res = probeSessionSlotFast(s, slot, availRooms, fastIdx);
          if (res.freeRooms.length) {
            openWindows++;
            candidateWindows.push({window: winLabel, status: 'open', rule: 'Open', detail: `Available in ${res.freeRooms.slice(0, 3).map(rm => `${rm.code} (${rm.capacity})`).join(', ')}.`});
          } else {
            candidateWindows.push({window: winLabel, status: 'blocked_by_placed', rule: res.rule, detail: res.detail});
          }
        }
      }
      const lastRule = candidateWindows.at(-1).rule;
      byRule[lastRule] = (byRule[lastRule] || 0) + 1;
    }

    const selfEmpty = !instructor || !strictRooms.length || !allBlocks.length || selfValidWindows === 0;
    let tier, tierLabel, sectionInevitable, verdict, proofScope, notEstablished, decisionNeeded;
    if (selfEmpty) {
      tier = 'tier1_individual_impossible';
      tierLabel = 'Tier 1 · Individually impossible under current inputs';
      sectionInevitable = true;
      verdict = `${sessionLabel(s)} has 0 valid placements even on an empty timetable (checked ${allBlocks.length} grid windows, ${strictRooms.length} capacity-eligible rooms).`;
      proofScope = `Verified across full domain at input hash ${inHash}.`;
      notEstablished = 'Whether section demand, room capacity/type, fixed-time lock, or availability calendar should be updated.';
      decisionNeeded = `Verify demand (${s.demand}), classroom type (${reqType || 'Any'}), fixed-time lock, or ${s.instructor || 'staff'} availability.`;
    } else if (openWindows > 0) {
      tier = 'tier3_search_stopped';
      tierLabel = 'Tier 3 · Open placement exists (semester can fit +1 section)';
      sectionInevitable = false;
      verdict = `${sessionLabel(s)} has ${openWindows} conflict-free window(s) open right now while keeping all other placed sessions fixed.`;
      proofScope = `Checked ${allBlocks.length} configured windows at input hash ${inHash}.`;
      notEstablished = 'Infeasibility is NOT established — generate a candidate schedule to place this section without relaxing rules.';
      decisionNeeded = `Generate a candidate schedule in Schedule review to assign ${sessionLabel(s)} to an open window.`;
    } else {
      tier = 'tier2_frozen_conflict';
      tierLabel = 'Tier 2 · Blocked while current placements stay fixed (could replace another)';
      sectionInevitable = false;
      verdict = `${sessionLabel(s)} has ${selfValidWindows} self-feasible window(s), but 0 remain open while current placements are held fixed.`;
      proofScope = `Exhausted ${allBlocks.length} windows against current frozen placements (input hash ${inHash}).`;
      notEstablished = `Does NOT prove global impossibility: ${sessionLabel(s)} could replace or rearrange competing placed sessions, or fit under a reviewed constraint change.`;
      decisionNeeded = nonLecCount > 5
        ? `Verify whether ${s.instructor} (${nonLecCount} non-lecture sections) is a coordinator or attending instructor, or preview constraint changes.`
        : `Decide whether ${sessionLabel(s)} should displace a competing session or preview constraint changes in Schedule review.`;
    }

    return {
      section: sessionLabel(s),
      course: s.course,
      activityType: sessionType(s),
      demand: s.demand,
      instructor: s.instructor || 'Unassigned',
      instructorRoleNote: !instructor
        ? 'No valid instructor assigned.'
        : (s.kind === 'Lab' && nonLecCount > 5
          ? `${s.instructor} appears on ${nonLecCount} non-lecture sections — verify coordinator vs. attending teacher.`
          : 'Assigned teaching staff (physical attendance checked).'),
      linkedActivities: s.kind === 'Lab' ? (s.linkedSection ? `Parent lecture: ${s.linkedSection}` : 'Entire course') : 'Lecture section',
      eligibleRoomsCount: strictRooms.length,
      maxRoomCapacity: maxCap,
      requiredType: reqType || 'Any',
      sampleRooms: strictRooms.slice(0, 5).map(r => `${r.code} (${r.capacity})`),
      tier,
      tierLabel,
      sectionInevitable,
      canFitWithoutMovingOthers: openWindows > 0,
      verdict,
      proofScope,
      whatItDoesNotEstablish: notEstablished,
      decisionNeeded,
      totalGridWindows: allBlocks.length,
      selfValidWindows,
      openWindows,
      byRule,
      candidateWindows,
      inputHash: inHash
    };
  });
}

function renderFitDiagnosticsPanel(surface = 'planning') {
  const diag = diagnoseWorkspaceFit();
  if (!diag.problemRows.length) return '';
  const actionButton = surface === 'issues'
    ? `<button type="button" class="primary" data-open-fit-all>Best scenario (preview constraint changes in Schedule review) →</button>`
    : `<button type="button" class="primary" data-fit-all-schedule>Fit all sessions (preview hypothetical constraint changes)</button>`;
  const knownLabels = new Set(allSessions().map(sessionLabel));
  const inspectableRows = diag.problemRows.filter(r => knownLabels.has(r.session));
  const inspectableSet = new Set(inspectableRows.map(r => r.session));
  const visibleRows = diag.problemRows.slice(0, 30);
  const selectedRow = inspectableRows.find(r => r.session === inspectedWorkspaceSession) || inspectableRows[0];
  if (selectedRow) inspectedWorkspaceSession = selectedRow.session;
  const ev = selectedRow ? inspectWorkspaceSection(selectedRow.session) : null;
  const ruleTally = ev ? Object.entries(ev.byRule).map(([k, v]) => `${esc(k)}: ${v}`).join(' · ') : '';

  return `<section class="panel" id="fit-diagnostics-panel"><div class="section-heading"><h2>Errors, unplaced sessions &amp; ways to fit everything</h2><span>${diag.unplacedCount} unplaced · ${diag.errorCount} hard error(s)</span></div><div class="panel-content">
    <p>${esc(diag.summary)}${diag.problemRows.length > visibleRows.length ? ` Showing first ${visibleRows.length} of ${diag.problemRows.length} rows (all ${inspectableRows.length} sessions are selectable in the inspector below).` : ''}</p>
    <div class="table-wrap"><table><thead><tr><th>Session</th><th>Course</th><th>Problem</th><th>Possible way to fit</th><th>Evidence</th></tr></thead><tbody>${visibleRows.map(r => `<tr><td>${esc(r.session)}</td><td>${esc(r.course)}</td><td>${esc(r.problem)}</td><td>${esc(r.wayToFit)}</td><td>${inspectableSet.has(r.session) ? `<button type="button" data-inspect-session="${esc(r.session)}">Explain</button>` : '—'}</td></tr>`).join('')}</tbody></table></div>
    ${ev ? `<details open class="relax-details evidence-inspector"><summary>Why wasn’t this section placed / clean? · ${esc(ev.section)} (input hash ${esc(ev.inputHash)})</summary>
      <div class="evidence-picker"><label>Select session to inspect <select id="workspace-inspect-section">${inspectableRows.map(r => `<option value="${esc(r.session)}" ${r.session === ev.section ? 'selected' : ''}>${esc(r.session)} · ${esc(r.course)} (${esc(r.problem)})</option>`).join('')}</select></label></div>
      <div class="evidence-card">
        <p><span class="tag">${esc(ev.tierLabel)}</span> <span class="tag">${esc(ev.sectionInevitable ? 'Individually impossible under current inputs' : ev.canFitWithoutMovingOthers ? 'Semester can fit +1 section now' : 'Could replace another placed section')}</span></p>
        <div class="table-wrap"><table><tbody>
          <tr><th>Session &amp; demand</th><td>${esc(ev.section)} · ${esc(ev.course)} · ${esc(ev.activityType)} (${ev.demand} students · ${esc(ev.linkedActivities)})</td></tr>
          <tr><th>Instructor &amp; role</th><td><strong>${esc(ev.instructor)}</strong> — ${esc(ev.instructorRoleNote)}</td></tr>
          <tr><th>Eligible rooms</th><td>${ev.eligibleRoomsCount} room(s) seat ≥ ${ev.demand} (max compatible: ${ev.maxRoomCapacity} seats, type: ${esc(ev.requiredType)}${ev.sampleRooms.length ? ' · ' + esc(ev.sampleRooms.join(', ')) : ''})</td></tr>
          <tr><th>What this establishes</th><td>${esc(ev.verdict)} <em>(${esc(ev.proofScope)})</em></td></tr>
          <tr><th>What this does NOT establish</th><td>${esc(ev.whatItDoesNotEstablish)}</td></tr>
          <tr><th>Decision needed</th><td><strong>${esc(ev.decisionNeeded)}</strong></td></tr>
        </tbody></table></div>
        <p><strong>Candidate windows (${ev.totalGridWindows} total):</strong> ${ev.selfValidWindows} self-feasible · ${ev.openWindows} open right now${ruleTally ? ` (${ruleTally})` : ''}</p>
        ${ev.candidateWindows.length ? `<details><summary>Inspect all ${ev.candidateWindows.length} candidate time windows &amp; eliminating rules</summary><div class="table-wrap"><table><thead><tr><th>Window</th><th>Status</th><th>Rule</th><th>Detail</th></tr></thead><tbody>${ev.candidateWindows.map(w => `<tr><td>${esc(w.window)}</td><td>${esc(w.status)}</td><td>${esc(w.rule)}</td><td>${esc(w.detail)}</td></tr>`).join('')}</tbody></table></div></details>` : ''}
      </div>
    </details>` : ''}
    ${diag.waysToFitAll.length ? `<h3>Recommended ways to fit all sessions</h3><ul>${diag.waysToFitAll.map(w => `<li>${esc(w)}</li>`).join('')}</ul>` : ''}
    ${renderFitWaysComparisonBlock()}
    <div class="toolbar">${actionButton}<button type="button" data-quick-relax="splitOversizedSections">Split oversized</button><button type="button" data-quick-relax="softRulesAndCohorts">Soften blocking rules</button><button type="button" data-quick-relax="allowRoomOverflow">Allow overflow</button></div>
  </div></section>`;
}

function buildScheduleReview(stage, seatWeight, relaxOptions = null) {
  const relax = relaxOptions ? {...relaxOptions} : {};
  const anyRelax = Object.values(relax).some(Boolean);
  const baseline = clone(data);
  const candidate = clone(data);
  const before = computeScheduleMetrics();
  const constraintChanges = [];
  const splitAddedRecords = [];

  if (relax.splitOversizedSections) {
    const validTypes = new Set(candidate.classroomTypes.map(t => t.name));
    candidate.courses.forEach((course, courseIndex) => {
      if (!courseIsEnabled(course)) return;
      for (const [listKey, kind] of [['sections', 'Section'], ['labs', 'Lab']]) {
        const list = course[listKey] || [];
        const additions = [];
        const existingNames = new Set(list.map(item => item.name));
        for (const rec of list) {
          const req = sessionRoomRequirement(kind, rec, course, candidate.classrooms);
          const reqType = validTypes.has(req) ? req : '';
          const typeRooms = candidate.classrooms.filter(r => !reqType || r.type === reqType);
          const maxCap = Math.max(0, ...typeRooms.map(r => r.capacity));
          if (!maxCap || rec.demand <= maxCap) continue;
          const partsCount = Math.ceil(rec.demand / maxCap);
          if (partsCount > 4) continue;
          const origDemand = rec.demand;
          const baseShare = Math.floor(origDemand / partsCount);
          let rem = origDemand - baseShare * partsCount;
          rec.demand = baseShare + (rem > 0 ? (rem--, 1) : 0);
          const createdNames = [rec.name];
          for (let p = 2; p <= partsCount; p++) {
            let newName = `${rec.name}-${p}`;
            while (existingNames.has(newName)) newName += 'B';
            existingNames.add(newName);
            const share = baseShare + (rem > 0 ? (rem--, 1) : 0);
            const cloneRec = {
              ...clone(rec),
              name: newName,
              demand: share,
              day: '',
              start: '',
              end: '',
              fixedTime: false
            };
            delete cloneRec._id;
            // Keep the split section's other weekly meetings (2+1 stays 2+1), unplaced.
            cloneRec.additionalMeetings = (rec.additionalMeetings || []).map(m => {
              const copy = {...clone(m), day: '', start: '', end: '', classroom: '', fixedTime: false};
              delete copy._id;
              return copy;
            });
            if (!cloneRec.additionalMeetings.length) delete cloneRec.additionalMeetings;
            additions.push(cloneRec);
            createdNames.push(newName);
            splitAddedRecords.push({courseIndex, course: course.code, listKey, name: newName});
          }
          constraintChanges.push({
            constraint: 'Classroom capacity limit',
            change: `Split ${origDemand}-student session into ${partsCount} parallel sections (≤ ${maxCap} seats each)`,
            scope: `${createdNames[0]} → ${createdNames.join(', ')}`
          });
        }
        if (additions.length) list.push(...additions);
      }
    });
  }

  const seededMeetings = [];
  if (stage !== 'postreg') {
    candidate.courses.forEach(course => {
      if (!courseIsEnabled(course)) return;
      for (const [listKey, kind] of [['sections', 'Section'], ['labs', 'Lab']]) {
        (course[listKey] || []).forEach((rec, sessionIndex) => {
          if (isScheduled(rec) || rec.additionalMeetings?.length || !rec.instructor) return;
          if (!rec.pattern || !String(rec.pattern).includes('+')) return;
          const partsDurations = inspectWorkspace(candidate, () =>
            unplacedPatternParts({...rec, kind, course: course.code, courseIndex: candidate.courses.indexOf(course), sessionIndex})
          );
          if (partsDurations.length > 1) {
            rec.blocks = Math.round((partsDurations[0] + 10) / 60);
            rec.additionalMeetings = partsDurations.slice(1).map(dur => ({
              blocks: Math.round((dur + 10) / 60),
              day: '',
              start: '',
              end: '',
              classroom: ''
            }));
            seededMeetings.push(rec);
          }
        });
      }
    });
  }

  const originalSessions = allSessions();
  const candidateSessionsToPlace = inspectWorkspace(candidate, allSessions);
  const changes = [];
  const evaluationLimit = anyRelax ? 9000 : 4500;
  const deadline = performance.now() + (anyRelax ? 4500 : 3000);
  let evaluations = 0;
  const limitReached = () => evaluations >= evaluationLimit || performance.now() >= deadline;
  const unlockedLocks = [];

  let issues = inspectWorkspace(candidate, () => {
    const byDuration = new Map();
    const issuesBefore = scheduleIssues();
    const affected = new Set([
      ...issuesBefore.map(issue => issue.courseIndex),
      ...candidateSessionsToPlace.filter(s => !isScheduled(s)).map(s => s.courseIndex)
    ]);
    const orderedSessions = [...candidateSessionsToPlace].sort((a, b) =>
      Number(!isScheduled(b)) - Number(!isScheduled(a)) ||
      Number(affected.has(b.courseIndex)) - Number(affected.has(a.courseIndex)) ||
      b.demand - a.demand
    );
    let findings = issuesBefore;
    const passes = anyRelax ? 3 : 2;
    for (let pass = 0; pass < passes; pass++) {
      for (const session of orderedSessions) {
        if (limitReached()) return findings;
        const record = sessionRecord(candidate, session);
        const previous = placement(record);
        const isPlaced = isScheduled(record);
        if (!isPlaced && !record.instructor) continue;
        const lockedByStageOrPin = stage === 'postreg' || record.fixedTime === true;
        if (!isPlaced && lockedByStageOrPin && !relax.unlockFixedTimes) continue;
        const room = data.classrooms.find(r => r.code === previous.classroom);
        const department = data.courses[session.courseIndex].department;
        const requirement = sessionRoomRequirement(session.kind, previous, data.courses[session.courseIndex]);
        const requiredType = data.classroomTypes.some(t => t.name === requirement) ? requirement : '';
        let allowedRooms = data.classrooms.filter(r => r.capacity >= session.demand && (!requiredType || r.type === requiredType));
        if (relax.allowRoomOverflow) {
          const overflowRooms = data.classrooms
            .filter(r => !allowedRooms.includes(r) && (!requiredType || r.type === requiredType))
            .sort((a, b) => b.capacity - a.capacity);
          const anyTypeRooms = data.classrooms
            .filter(r => !allowedRooms.includes(r) && !overflowRooms.includes(r))
            .sort((a, b) => b.capacity - a.capacity);
          allowedRooms = [...allowedRooms, ...overflowRooms, ...anyTypeRooms];
        }
        const timeLocked = lockedByStageOrPin && !relax.unlockFixedTimes;
        const duration = isPlaced ? minutes(record.end) - minutes(record.start) : unplacedMeetingDuration(session);
        if (!timeLocked && !byDuration.has(duration)) byDuration.set(duration, configuredBlocks(duration));
        const slots = isPlaced ? [{day:previous.day, start:previous.start, end:previous.end}] : [];
        if (!timeLocked) {
          for (const blk of byDuration.get(duration)) {
            if (!slots.some(s => s.day === blk.day && s.start === blk.start && s.end === blk.end)) slots.push(blk);
          }
        }
        const existingUnrelaxedHard = new Set(
          findings.filter(i => i.severity === 'error' && !isIssueRelaxed(i, relax)).map(issueIdentity)
        );
        const sessionInHardError = isPlaced && findings.some(i =>
          i.severity === 'error' && (i.description.includes(session.name) || i.courseIndex === session.courseIndex)
        );
        const slotsToTry = (stage === 'repair' && isPlaced && !sessionInHardError)
          ? [{day: previous.day, start: previous.start, end: previous.end}]
          : slots;
        const score = (candPlacement, selectedRoom, checks) => {
          const movedTime = candPlacement.day !== session.day || candPlacement.start !== session.start || candPlacement.end !== session.end;
          const movedDay = Number(Boolean(session.day && candPlacement.day && candPlacement.day !== session.day));
          const sameDayShift = Number(Boolean(session.day && candPlacement.day === session.day && (candPlacement.start !== session.start || candPlacement.end !== session.end)));
          const brokeLock = Number(lockedByStageOrPin && movedTime);
          const unrelaxedErrors = checks.filter(i => i.severity === 'error' && !isIssueRelaxed(i, relax)).length;
          const relaxedErrors = checks.filter(i => i.severity === 'error' && isIssueRelaxed(i, relax)).length;
          const affinity = data.buildingScores.find(r => r.department === department && r.building === selectedRoom?.building)?.score ?? 0;
          const seatFit = selectedRoom ? Math.min(100, session.demand / Math.max(1, selectedRoom.capacity) * 100) : 0;
          const overflowSeats = selectedRoom ? Math.max(0, session.demand - selectedRoom.capacity) : session.demand;
          const ranking = -(seatFit * seatWeight + affinity * (100 - seatWeight));
          const movedRoom = Number(candPlacement.classroom !== session.classroom);
          const disruptionTier = !isPlaced ? 0 : movedDay ? 3 : sameDayShift ? 2 : movedRoom ? 1 : 0;
          const preferences = stage === 'repair'
            ? [brokeLock, overflowSeats, disruptionTier, movedDay, sameDayShift, movedRoom, ranking]
            : stage === 'review'
              ? [brokeLock, overflowSeats, Number(movedTime), movedRoom, ranking]
              : [brokeLock, overflowSeats, ranking, Number(movedTime), movedRoom];
          return anyRelax
            ? [unrelaxedErrors, Number(!isScheduled(candPlacement)), relaxedErrors, checks.length, ...preferences]
            : stage === 'repair'
              ? [checks.filter(i => i.severity === 'error').length, Number(!isScheduled(candPlacement)), disruptionTier, checks.length, ranking]
              : [checks.filter(i => i.severity === 'error').length, Number(!isScheduled(candPlacement)), checks.length, Number(movedTime), movedRoom, ranking];
        };
        let best = previous, bestFindings = findings, bestScore = score(previous, room, findings);
        for (const slot of slotsToTry) {
          for (const candidateRoom of allowedRooms) {
            if (limitReached()) break;
            const next = {...slot, classroom:candidateRoom.code};
            if (JSON.stringify(next) === JSON.stringify(previous)) continue;
            Object.assign(record, next);
            evaluations++;
            const checks = scheduleIssues();
            if (checks.some(i => i.severity === 'error' && !isIssueRelaxed(i, relax) && !existingUnrelaxedHard.has(issueIdentity(i)))) continue;
            const nextScore = score(next, candidateRoom, checks);
            const firstDifference = nextScore.findIndex((value, index) => value !== bestScore[index]);
            if (firstDifference !== -1 && nextScore[firstDifference] < bestScore[firstDifference]) {
              best = next; bestScore = nextScore; bestFindings = checks;
            }
          }
          if (limitReached()) break;
        }
        Object.assign(record, best);
        if (relax.unlockFixedTimes && record.fixedTime === true && (best.day !== session.day || best.start !== session.start || best.end !== session.end)) {
          record.fixedTime = false;
          unlockedLocks.push(sessionLabel(session));
        }
        findings = bestFindings;
      }
    }
    return findings;
  });

  if (relax.softRulesAndCohorts) {
    let convertedAnyRule = false;
    for (const [key, prefix, label] of [
      ['standardRules', 'Rule violation: ', 'Standard relationship'],
      ['orderRules', 'Sequence rule violation: ', 'Order relationship']
    ]) {
      (candidate[key] || []).forEach(rule => {
        if (rule.enforcement === 'Hard' && issues.some(i => i.severity === 'error' && i.title === prefix + rule.name)) {
          rule.enforcement = 'Soft';
          convertedAnyRule = true;
          constraintChanges.push({
            constraint: `${label}: ${rule.name}`,
            change: 'Converted from Hard to Soft',
            scope: rule.elements || `${rule.before} → ${rule.after}`
          });
        }
      });
    }
    if (convertedAnyRule) {
      issues = inspectWorkspace(candidate, scheduleIssues);
    }
  }
  if (unlockedLocks.length) {
    constraintChanges.push({
      constraint: 'Fixed time lock',
      change: 'Unlocked fixed time to fit conflicting/unplaced sessions',
      scope: unlockedLocks.join(', ')
    });
  }
  if (anyRelax) {
    for (const issue of issues.filter(i => i.severity === 'error' && isIssueRelaxed(i, relax))) {
      constraintChanges.push({
        constraint: issue.title,
        change: 'Allowed as a reviewed constraint exception',
        scope: issue.description
      });
    }
  }

  for (const rec of seededMeetings) {
    if (Array.isArray(rec.additionalMeetings)) {
      const kept = rec.additionalMeetings.filter(isScheduled);
      if (kept.length) rec.additionalMeetings = kept;
      else {
        delete rec.additionalMeetings;
        delete rec.blocks;
      }
    }
  }

  let unchangedCount = 0, roomOnlyCount = 0, sameDayTimeCount = 0, dayChangeCount = 0, newlyPlacedCount = 0, displacedCount = 0;
  const affectedInstructorsSet = new Set();
  const affectedDepartmentsSet = new Set();

  for (const session of originalSessions) {
    const next = sessionRecord(candidate, session);
    const wasPlaced = isScheduled(session);
    const nowPlaced = isScheduled(next);
    const dept = candidate.courses[session.courseIndex]?.department || '';
    if (JSON.stringify(placement(session)) === JSON.stringify(placement(next))) {
      if (wasPlaced) unchangedCount++;
      continue;
    }
    let changeType = 'Changed';
    if (!wasPlaced && nowPlaced) {
      changeType = 'Newly placed';
      newlyPlacedCount++;
      if (dept) affectedDepartmentsSet.add(dept);
    } else if (wasPlaced && !nowPlaced) {
      changeType = 'Displaced';
      displacedCount++;
      if (session.instructor) affectedInstructorsSet.add(session.instructor);
      if (dept) affectedDepartmentsSet.add(dept);
    } else if (session.day === next.day && session.start === next.start && session.end === next.end) {
      changeType = 'Room only';
      roomOnlyCount++;
      if (dept) affectedDepartmentsSet.add(dept);
    } else if (session.day === next.day) {
      changeType = 'Same-day shift';
      sameDayTimeCount++;
      if (session.instructor) affectedInstructorsSet.add(session.instructor);
      if (dept) affectedDepartmentsSet.add(dept);
    } else {
      changeType = 'Day change';
      dayChangeCount++;
      if (session.instructor) affectedInstructorsSet.add(session.instructor);
      if (dept) affectedDepartmentsSet.add(dept);
    }
    const oldRoom = baseline.classrooms.find(room => room.code === session.classroom);
    const newRoom = candidate.classrooms.find(room => room.code === next.classroom);
    const reason = !wasPlaced ? (newRoom && newRoom.capacity < session.demand ? 'Fit unplaced session (with capacity exception)' : 'Assign an open time and room') :
      oldRoom && oldRoom.capacity < session.demand ? 'Meet section capacity' :
      session.day !== next.day || session.start !== next.start ? 'Reduce schedule conflicts' : 'Improve room fit or resolve a room conflict';
    changes.push({name:sessionLabel(session), course:session.course, changeType, before:placementText(session), after:placementText(next), reason});
  }
  for (const added of splitAddedRecords) {
    const rec = (candidate.courses[added.courseIndex]?.[added.listKey] || []).find(r => r.name === added.name);
    if (rec) {
      newlyPlacedCount++;
      changes.push({
        name: rec.name,
        course: added.course,
        changeType: 'Newly placed',
        before: `New split section (${rec.demand} students)`,
        after: placementText(rec),
        reason: 'Parallel split section to fit within classroom seat capacity'
      });
    }
  }
  const disruption = {
    unchangedCount,
    roomOnlyCount,
    sameDayTimeCount,
    dayChangeCount,
    newlyPlacedCount,
    displacedCount,
    affectedInstructors: [...affectedInstructorsSet].sort(),
    affectedDepartments: [...affectedDepartmentsSet].sort()
  };
  const after = inspectWorkspace(candidate, computeScheduleMetrics);
  const activeRelaxLabels = [];
  if (relax.splitOversizedSections) activeRelaxLabels.push(RELAX_OPTION_LABELS.splitOversizedSections);
  if (relax.unlockFixedTimes) activeRelaxLabels.push('Unlock fixed/frozen times when needed');
  if (relax.softRulesAndCohorts) activeRelaxLabels.push('Relax hard academic-block, cohort & sequence rules to soft');
  if (relax.relaxTravelAndGap) activeRelaxLabels.push('Relax inter-building travel & room turnaround gaps');
  if (relax.allowRoomOverflow) activeRelaxLabels.push('Allow room capacity overflow in largest classroom');
  if (relax.ignoreUnavailability) activeRelaxLabels.push('Allow overriding staff/room unavailable windows');

  return {
    baseline: JSON.stringify(baseline),
    candidate,
    changes,
    disruption,
    constraintChanges,
    activeRelaxLabels,
    issues,
    before,
    after,
    limitReached: limitReached()
  };
}

function buildFitAllScheduleReview(stage, seatWeight) {
  const placeableSessions = allSessions().filter(s => s.instructor && data.instructors.some(p => p.name + ' ' + p.surname === s.instructor));
  const ladder = [
    null,
    {splitOversizedSections: true},
    {unlockFixedTimes: true, softRulesAndCohorts: true},
    {splitOversizedSections: true, unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true},
    {unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true},
    {splitOversizedSections: true, unlockFixedTimes: true, softRulesAndCohorts: true, relaxTravelAndGap: true, allowRoomOverflow: true, ignoreUnavailability: true}
  ];
  let best = null;
  for (const step of ladder) {
    const candidateReview = buildScheduleReview(stage === 'postreg' && step ? 'initial' : stage, seatWeight, step);
    const unrelaxedHard = candidateReview.issues.filter(i => i.severity === 'error' && !isIssueRelaxed(i, step || {})).length;
    const unplacedPlaceable = inspectWorkspace(candidateReview.candidate, () =>
      allSessions().filter(s => s.instructor && data.instructors.some(p => p.name + ' ' + p.surname === s.instructor) && !isScheduled(s)).length
    );
    candidateReview._score = [unplacedPlaceable, unrelaxedHard, candidateReview.constraintChanges.length, candidateReview.issues.length];
    if (!best) best = candidateReview;
    else {
      const diff = candidateReview._score.findIndex((v, idx) => v !== best._score[idx]);
      if (diff !== -1 && candidateReview._score[diff] < best._score[diff]) best = candidateReview;
    }
    if (placeableSessions.length === 0 || (unplacedPlaceable === 0 && unrelaxedHard === 0)) break;
  }
  best.fitAllMode = true;
  return best;
}

function applyScheduleReview() {
  if (!scheduleReview?.changes.length && !scheduleReview?.constraintChanges?.length) return;
  if (scheduleReview.baseline !== JSON.stringify(data)) {
    scheduleReview = null;
    render();
    notify('The schedule changed since this review. Generate a new candidate.');
    return;
  }
  const {candidate, before, after, changes, disruption} = scheduleReview;
  checkpoint();
  data = candidate;
  const saved = persist();
  scheduleComparison = {before, after, changes, disruption, appliedAt:new Date().toISOString()};
  if (saved) try { localStorage.setItem(scheduleComparisonKey, JSON.stringify(scheduleComparison)); } catch (_) {}
  scheduleReview = null;
  render();
  notify(saved ? 'Schedule changes applied. Use Undo to restore the previous schedule.' : 'Schedule changes applied for this session. Export data to keep them.');
}

function renderDisruptionScorecard(disruption, filterValue = '', interactive = false) {
  if (!disruption) return '';
  const pills = [
    ['', `All moved (${disruption.roomOnlyCount + disruption.sameDayTimeCount + disruption.dayChangeCount + disruption.newlyPlacedCount + disruption.displacedCount})`],
    ['Room only', `Room only (${disruption.roomOnlyCount})`],
    ['Same-day shift', `Same-day shift (${disruption.sameDayTimeCount})`],
    ['Day change', `Day change (${disruption.dayChangeCount})`],
    ['Newly placed', `Newly placed (${disruption.newlyPlacedCount})`]
  ];
  return `<div class="disruption-scorecard" id="disruption-scorecard">
    <p><strong>Minimal-perturbation disruption scorecard:</strong> <strong>${disruption.unchangedCount}</strong> unchanged · <strong>${disruption.roomOnlyCount}</strong> room-only · <strong>${disruption.sameDayTimeCount}</strong> same-day shift · <strong>${disruption.dayChangeCount}</strong> day change · <strong>${disruption.newlyPlacedCount}</strong> newly placed${disruption.displacedCount ? ` · <strong>${disruption.displacedCount}</strong> displaced` : ''} · <strong>${disruption.affectedInstructors.length}</strong> instructor(s) &amp; <strong>${disruption.affectedDepartments.length}</strong> dept(s) affected.</p>
    ${interactive ? `<div class="actions">${pills.map(([val, lbl]) => `<button type="button" class="${filterValue === val ? 'primary' : ''}" data-disruption-filter="${esc(val)}">${esc(lbl)}</button>`).join('')}</div>` : ''}
  </div>`;
}

function planningSubnav(active) {
  return `<div class="view-switch" role="navigation" aria-label="Schedule planning">${[
    ['planning','planning','Schedule review'], ['counterfactual','planning/counterfactual','Capacity comparison'],
    ['session','planning/session','Room comparison']
  ].map(([key, route, name]) => `<a ${active===key?'class="selected" aria-current="page"':''} href="#${route}">${name}</a>`).join('')}</div>`;
}

function scheduleReviewPage() {
  const sessions = allSessions();
  const metrics = computeScheduleMetrics();
  const review = scheduleReview;
  const fresh = review?.baseline === JSON.stringify(data);
  const issueCount = review?.issues.length ?? 0;
  const relaxState = scheduleSettings.relax ||= {};
  const activeDisruptionFilter = scheduleSettings.disruptionFilter || '';
  const visibleChanges = review?.changes
    ? (activeDisruptionFilter ? review.changes.filter(c => c.changeType === activeDisruptionFilter) : review.changes)
    : [];
  const canApply = Boolean(fresh && (review?.changes.length || review?.constraintChanges?.length));
  const reviewUnplaced = review?.after?.unplacedSessions ?? 0;
  const reviewHard = review ? review.issues.filter(i => i.severity === 'error').length : 0;
  main.innerHTML = heading('Schedule review','Generate candidate placements and review the changes before applying them.') + planningSubnav('planning') +
    statCards([
      ['Active sections and labs',sessions.length,`${metrics.unplacedSessions} awaiting a time`],
      ['Schedule errors',metrics.hardErrors,'Review the current schedule before changing assignments'],
      ['Booked seat fill',`${metrics.seatFillPct}%`,`${metrics.wastedSeatHours} unused seat-hours`]
    ]) +
    `<section class="panel"><div class="section-heading"><h2>Placement settings</h2><button type="button" data-open-spreadsheets>Spreadsheet import and export</button></div><div class="panel-content">
      <div class="form-grid"><label>Planning stage<select id="schedule-stage">${[
        ['initial','Initial placement'],['review','Faculty review'],['repair','Published schedule repair (minimal disruption)'],['postreg','Room changes after registration']
      ].map(([value,label])=>`<option value="${value}" ${scheduleSettings.stage===value?'selected':''}>${label}</option>`).join('')}</select></label>
      <label>Seat fit weight (%)<input id="schedule-seat-weight" type="number" min="0" max="100" step="1" value="${scheduleSettings.seatWeight}"></label></div>
      <details class="relax-details"><summary>Constraint relaxations (to fit unplaced or conflicting sessions)</summary><div class="relax-controls">${Object.entries(RELAX_OPTION_LABELS).map(([key, label]) => `<label><input type="checkbox" data-relax-option="${key}" ${relaxState[key] ? 'checked' : ''}> ${esc(label)}</label>`).join('')}</div></details>
      <p>Fixed times stay in place unless unlocked above. Published schedule repair locks conflict-free sessions to their published times and prioritizes room-only swaps before same-day or weekday shifts. Room changes after registration preserve every meeting time.</p>
      <p>Seat fit and building preference rank suitable rooms. The search evaluates individual session moves within the configured teaching blocks.</p>
      <div class="toolbar"><button class="primary" type="button" data-generate-schedule>Generate schedule</button><button type="button" data-repair-schedule>Minimal-disruption repair</button><button type="button" data-fit-all-schedule>Fit all sessions</button><button type="button" data-export-schedule-csv>Export CSV</button></div>
    </div></section>` +
    (review ? `<section class="panel" id="schedule-changes" tabindex="-1"><div class="section-heading"><h2>Review schedule changes</h2><span>${review.changes.length} changed · ${reviewUnplaced} unplaced · ${issueCount} findings remain</span></div><div class="panel-content">
      <p>${fresh?'Review the candidate against your current schedule.':'The current schedule has changed. Generate a new candidate to continue.'} ${review.limitReached?'The search reached its evaluation limit.':''}</p>
      ${renderDisruptionScorecard(review.disruption, activeDisruptionFilter, review.changes.length > 0)}
      ${review.activeRelaxLabels?.length ? `<div class="notice"><strong>Best scenario found within search budget — hypothetical relaxation preview (${review.activeRelaxLabels.length} rule change(s), not approved university policy):</strong><p>Starting schedule had <strong>${review.before.unplacedSessions}</strong> unplaced session(s) and <strong>${review.before.hardErrors}</strong> hard error(s) → Preview places <strong>${review.after.scheduledCount}/${review.after.totalSessions}</strong> session(s) (${review.after.unplacedSessions} unplaced).</p><ul>${review.activeRelaxLabels.map(r => `<li>${esc(r)}</li>`).join('')}</ul>${review.constraintChanges?.length ? `<p><strong>Constraint changes &amp; audited exceptions (${review.constraintChanges.length}):</strong></p><div class="table-wrap"><table class="constraint-changes-table"><thead><tr><th>Constraint</th><th>Change</th><th>Affected sessions / scope</th></tr></thead><tbody>${review.constraintChanges.map(c => `<tr><td>${esc(c.constraint)}</td><td>${esc(c.change)}</td><td>${esc(c.scope)}</td></tr>`).join('')}</tbody></table></div>` : '<p>All sessions fit without needing any rule or lock exceptions.</p>'}</div>` : ''}
      ${review.changes.length ? (visibleChanges.length ? `<div class="table-wrap"><table><thead><tr><th>Section</th><th>Disruption tier</th><th>Current placement</th><th>Candidate placement</th><th>Reason</th></tr></thead><tbody>${visibleChanges.map(c=>`<tr><td>${esc(c.name)}</td><td><span class="tag">${esc(c.changeType || 'Changed')}</span></td><td>${esc(c.before)}</td><td>${esc(c.after)}</td><td>${esc(c.reason)}</td></tr>`).join('')}</tbody></table></div>` : '<p>No changes in this disruption tier.</p>') : (review.constraintChanges?.length ? '<p>Existing session times and rooms stay in place; review the constraint changes above to resolve blocking rules.</p>' : '<p>No improving placements were found within the current settings.</p>')}
      ${!review.activeRelaxLabels?.length && (reviewUnplaced > 0 || reviewHard > 0) ? `<p><button type="button" data-fit-all-schedule>Find constraint changes to fit remaining sessions</button></p>` : ''}
      <h3>Remaining findings</h3>${issueCount ? issueCards(review.issues) : '<p>The candidate passes the schedule checks.</p>'}
      <div class="toolbar"><button class="primary" type="button" data-apply-schedule-review ${canApply?'':'disabled'}>Apply reviewed changes</button><button type="button" data-discard-schedule-review>Discard candidate</button></div>
    </div></section>` : renderFitDiagnosticsPanel('planning')) +
    `<section class="panel"><div class="section-heading"><h2>Current placements</h2><a class="text-link" href="#timetable">Open timetable →</a></div><div class="panel-content"><div class="table-wrap"><table><thead><tr><th>Section</th><th>Placement</th><th>Demand</th><th>Time lock</th></tr></thead><tbody>${sessions.map(s=>`<tr><td><a href="#courses/edit/${s.courseIndex}" class="text-link">${esc(sessionLabel(s))}</a></td><td>${esc(placementText(s))}</td><td>${s.demand}</td><td><button type="button" aria-pressed="${s.fixedTime===true}" data-pin-session="${esc(sessionKey(s))}">${s.fixedTime===true?'Fixed time':'Movable'}</button></td></tr>`).join('')}</tbody></table></div></div></section>` +
    panel('Practice scenario','<p>Load a separate set of records with capacity, travel, and placement conflicts to practice reviewing changes. Use Undo to recover your current workspace.</p><button type="button" data-trigger-demo-scenario>Load conflict scenario</button>');
  main.querySelector('#schedule-stage').onchange = event => {
    scheduleSettings.stage = event.target.value;
    scheduleReview = null;
    render();
  };
  main.querySelector('#schedule-seat-weight').onchange = event => {
    const weight = event.target.valueAsNumber;
    if (!Number.isInteger(weight) || weight < 0 || weight > 100) {
      event.target.value = scheduleSettings.seatWeight;
      notify('Enter a whole percentage from 0 to 100.');
      return;
    }
    scheduleSettings.seatWeight = weight;
    scheduleReview = null;
    render();
  };
  main.querySelectorAll('[data-relax-option]').forEach(box => {
    box.onchange = () => {
      relaxState[box.dataset.relaxOption] = box.checked;
      scheduleReview = null;
    };
  });
}

function generateScheduleCandidate() {
  const relax = scheduleSettings.relax && Object.values(scheduleSettings.relax).some(Boolean)
    ? {...scheduleSettings.relax}
    : undefined;
  scheduleReview = buildScheduleReview(scheduleSettings.stage, scheduleSettings.seatWeight, relax);
  if (currentRoute() !== 'planning') location.hash = 'planning';
  render();
  main.querySelector('#schedule-changes')?.focus();
}

function generateFitAllCandidate() {
  scheduleReview = buildFitAllScheduleReview(scheduleSettings.stage, scheduleSettings.seatWeight);
  if (currentRoute() !== 'planning') location.hash = 'planning';
  render();
  main.querySelector('#schedule-changes')?.focus();
}

function roomTypeCapacity(slots) {
  const sessionsInScope = scheduledSessions().filter(session=>slots.some(slot=>
    slot.day.toUpperCase()===session.day && overlaps(minutes(slot.start),minutes(slot.end),minutes(session.start),minutes(session.end))));
  return data.classroomTypes.map(type => {
    const rooms = data.classrooms.filter(room => room.type === type.name);
    let roomMinutes = 0, seatMinutes = 0;
    for (const room of rooms) {
      const dayEnds = new Map();
      for (const slot of slots) {
        if (!roomWindow(room, slot.day.toUpperCase(), slot.start, slot.end).free) continue;
        const start = Math.max(minutes(slot.start), dayEnds.get(slot.day) || 0);
        const end = minutes(slot.end);
        const freeMinutes = Math.max(0, end - start);
        dayEnds.set(slot.day, Math.max(start,end));
        roomMinutes += freeMinutes;
        seatMinutes += freeMinutes * room.capacity;
      }
    }
    const sessions = sessionsInScope.filter(session => rooms.some(room => room.code === session.classroom));
    const additionalSeats = sessions.reduce((total,session) => {
      const room = rooms.find(room => room.code === session.classroom);
      return total + Math.max(0, Math.ceil(session.demand * (100 + scheduleSettings.surgePercent) / 100) - room.capacity);
    },0);
    return {type:type.name, rooms:rooms.length, roomHours:Math.round(roomMinutes/6)/10, seatHours:Math.round(seatMinutes/60), additionalSeats};
  });
}

function counterfactualPage() {
  const current = computeScheduleMetrics();
  const comparison = scheduleComparison;
  const metrics = [
    ['Booked seat fill','seatFillPct','%'],['Unused booked capacity','wastedSeatHours',' seat-hours'],
    ['Sections over capacity','overflowSections',''],['Unplaced sessions','unplacedSessions',''],
    ['Travel and turnaround findings','travelViolations',''],['Cohort and rule findings','cohortClashes',''],
    ['Building preference score','avgBuildingScore',' / 100']
  ];
  const daySlots = data.timeStructure.filter(slot=>!scheduleSettings.capacityDay || slot.day===scheduleSettings.capacityDay);
  const slotOptions = [...new Set(daySlots.map(slot=>`${slot.start}–${slot.end}`))].sort();
  if (!slotOptions.includes(scheduleSettings.capacitySlot)) scheduleSettings.capacitySlot = '';
  const slots = daySlots.filter(slot=>!scheduleSettings.capacitySlot || `${slot.start}–${slot.end}`===scheduleSettings.capacitySlot)
    .sort((a,b)=>a.start.localeCompare(b.start));
  const capacities = roomTypeCapacity(slots);
  main.innerHTML = heading('Capacity comparison','Review saved schedule results and room availability for the current timetable.') + planningSubnav('counterfactual') +
    `<section class="panel"><div class="section-heading"><h2>Schedule measurements</h2></div><div class="panel-content">
      ${comparison?`<p>Last applied comparison · ${esc(new Date(comparison.appliedAt).toLocaleDateString())}. The current column reflects subsequent edits and Undo.</p>${renderDisruptionScorecard(comparison.disruption,'',false)}`:'<p>Apply a reviewed schedule to save its before and after measurements here.</p>'}
      <div class="table-wrap"><table><thead><tr><th>Measure</th>${comparison?'<th>Before changes</th><th>After changes</th>':''}<th>Current schedule</th></tr></thead><tbody>${metrics.map(([label,key,unit])=>`<tr><th scope="row">${label}</th>${comparison?`<td>${esc(comparison.before[key])}${unit}</td><td>${esc(comparison.after[key])}${unit}</td>`:''}<td>${current[key]}${unit}</td></tr>`).join('')}</tbody></table></div></div></section>` +
    `<section class="panel"><div class="section-heading"><h2>Available capacity by room type</h2></div><div class="panel-content"><p>Counts configured time blocks that are free of bookings and room unavailability. Seat-hours measure seat capacity over time.</p>
      <div class="form-grid">${selectControl('capacity-day','Day',days,scheduleSettings.capacityDay,'All days')}${selectControl('capacity-slot','Time block',slotOptions,scheduleSettings.capacitySlot,'All configured blocks')}</div>
      <label>Demand increase per scheduled session (%)<input id="cf-surge-slider" type="range" min="0" max="50" step="5" value="${scheduleSettings.surgePercent}"><output id="cf-surge-value">${scheduleSettings.surgePercent}%</output></label>
      <p>The shortfall shows the additional seats needed in currently assigned rooms during the selected blocks. Review room changes separately.</p>
      <div class="table-wrap"><table><thead><tr><th>Room type</th><th>Rooms</th><th>Free room-hours</th><th>Free seat-hours</th><th>Seat shortfall at this demand</th></tr></thead><tbody>${capacities.map(r=>`<tr><th scope="row">${esc(r.type)}</th><td>${r.rooms}</td><td>${r.roomHours}</td><td>${r.seatHours}</td><td>${r.additionalSeats}</td></tr>`).join('')}</tbody></table></div>
    </div></section>`;
  const slider = main.querySelector('#cf-surge-slider');
  slider.oninput = () => { main.querySelector('#cf-surge-value').value = `${slider.value}%`; };
  slider.onchange = () => { scheduleSettings.surgePercent = Number(slider.value); render(); main.querySelector('#cf-surge-slider')?.focus(); };
  for (const [id,key] of [['capacity-day','capacityDay'],['capacity-slot','capacitySlot']]) {
    main.querySelector(`#${id}`).onchange = event => {
      scheduleSettings[key] = event.target.value;
      render();
      main.querySelector(`#${id}`)?.focus();
    };
  }
}
