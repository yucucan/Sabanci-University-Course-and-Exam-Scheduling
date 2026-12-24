/* Standalone zero-DOM workspace schema, normalization, and import validation.
   Shared directly by both browser scripts and server/workspace-state.ts without JSDOM. */
'use strict';
(function (root) {
  const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const DAY_UPPER = DAYS.map(d => d.toUpperCase());
  const STAFF_ROLES = ['Instructor', 'Teaching Assistant', 'Learning Assistant'];
  const STAFF_POLICIES = ['Check Conflicts', 'Coordinator Only', 'Team-Taught Pool'];
  const BLOCK_POLICIES = ['All-Pairs', 'Multi-Section Choice', 'Lectures Only', 'Soft (Weighted)', 'Off'];

  const WORKSPACE_TABLE_KEYS = [
    'campuses',
    'buildings',
    'faculties',
    'departments',
    'buildingScores',
    'classroomTypes',
    'courseTypes',
    'timeStructure',
    'campusTravel',
    'buildingTravel',
    'campusBuildingTravel',
    'instructors',
    'classrooms',
    'courses',
    'standardRules',
    'orderRules',
    'exams',
    'examWindows',
    'hardConstraints',
    'softConstraints'
  ];

  // Columns the scheduler reads from every row of an imported workbook table.
  const TABLE_COLUMNS = {
    academic_blocks: ['block', 'course'],
    instructor_preferences: ['instructor', 'day', 'slot', 'penalty'],
    fixed_times: ['section', 'part', 'day', 'start_slot'],
    weights: ['name', 'weight'],
    shared_students: ['exam_a', 'exam_b', 'shared_students']
  };

  const DEFAULT_PLANNING_RULES = {
    hardConstraints: [
      {name:'Academic conflict blocks (Cross-faculty)', scope:'University-wide · related courses & same-term cohorts', requirement:'Prevent faculty-designated academic conflict blocks and same-department/term compulsory courses from overlapping, evaluated across all faculties simultaneously.'},
      {name:'Instructor hard unavailability', scope:'Teaching staff · unavailable calendar periods', requirement:'Never assign a teaching session to a time block marked Unavailable in the instructor, TA, or LA calendar. Record preferred hours separately from unavailability.'},
      {name:'Inter-building & inter-campus travel time', scope:'Consecutive instructor & cohort sessions', requirement:'Enforce minimum travel minutes between buildings and campuses for consecutive classes so instructors and students can reach the next location within the break.'},
      {name:'Classroom turnaround gap', scope:'All teaching spaces · consecutive classes', requirement:'Preserve each classroom’s minimum turnaround gap between sequential sessions before the next class begins.'},
      {name:'Common academic event blocks', scope:'University-wide · protected hours', requirement:'Protect university-wide common academic event periods from regular course placements across all faculties.'},
      {name:'Confirmed fixed faculty time blocks', scope:'Courses with mandatory fixed slots', requirement:'Lock confirmed mandatory faculty time blocks (sabit zaman talepleri) in Schedule review. Record ordinary time requests as preferences.'},
      {name:'Approved institutional teaching windows', scope:'All course sessions', requirement:'Assign sessions strictly within permitted institutional teaching days and time intervals (08:40–19:30 slots configured in General).'},
      {name:'Classroom capacity & technical attributes', scope:'Each section and lab · Class Reqs', requirement:'Ensure classroom seat capacity meets expected section demand and matches required physical/technical attributes (Lecture Hall, Computer Laboratory, Science Lab).'},
      {name:'Faculty-defined weekly patterns & section counts', scope:'Course intake · alternative patterns (e.g., 2+2, 3+1)', requirement:'Select exactly one approved weekly hour distribution pattern per section (e.g., 2+2 or 3+1) and preserve faculty-defined section counts.'},
      {name:'Registration & Add/Drop schedule freeze', scope:'Published timetable · protected periods', requirement:'Freeze meeting days and times during student course registration and Add/Drop windows; allow post-registration room re-allocation when enrollments shift.'}
    ],
    softConstraints: [
      {name:'Minimize wasted classroom capacity (Seat fit)', scope:'All assigned classrooms · counterfactual efficiency', requirement:'Minimize empty seats in booked classrooms while preventing section overflow, reserving high-capacity halls for high-demand courses.', importance:90},
      {name:'Avoid student cohort clashes (Enrollment distribution)', scope:'Department & term enrollment distributions', requirement:'Minimize time overlaps weighted by each section’s expected enrollment distribution across departments and terms.', importance:85},
      {name:'Department building preference scores', scope:'Faculty & department building affinity', requirement:'Maximize department-specific building preference scores (0–100) when assigning sections to teaching buildings.', importance:75},
      {name:'Instructor preferred teaching hours', scope:'Teaching staff · Preferred calendar slots', requirement:'Reward placements in time blocks marked Preferred by the instructor and balance daily teaching loads between min and max targets.', importance:70},
      {name:'Preferred classroom requests (Faculty intake)', scope:'Faculty intake · Room request column', requirement:'Honor faculty-requested rooms where possible after capacity, technical attributes, availability, and university-wide conflict blocks are satisfied.', importance:65}
    ]
  };

  const INTAKE_FIELD_KEYS = [
    'credits',
    'openStatus',
    'doubleCodedCourse',
    'specialApproval',
    'weeklyHours',
    'capacity',
    'plannedSections',
    'sectionCapacity',
    'partOfTerm',
    'notes',
    'corequisites',
    'instructorRequest',
    'classRequirements',
    'correctionStatus',
    'roomRequest'
  ];

  const f = (key, label, type = 'text', options = null) => ({key, label, type, options});

  const SCHEMAS = {
    campuses: [f('name', 'Campus name')],
    buildings: [f('name', 'Building name'), f('campus', 'Campus', 'select', 'campuses')],
    faculties: [f('name', 'Faculty name')],
    departments: [f('name', 'Department name'), f('abbreviation', 'Abbreviation'), f('faculty', 'Faculty', 'select', 'faculties')],
    buildingScores: [f('department', 'Department', 'select', 'departmentCodes'), f('building', 'Building', 'select', 'buildings'), f('score', 'Score', 'number')],
    classroomTypes: [f('name', 'Classroom type')],
    courseTypes: [f('name', 'Course type')],
    timeStructure: [f('day', 'Day', 'select', DAYS), f('start', 'Start time', 'time'), f('end', 'End time', 'time')],
    campusTravel: [f('from', 'From campus', 'select', 'campuses'), f('to', 'To campus', 'select', 'campuses'), f('minutes', 'Minimum minutes', 'number')],
    buildingTravel: [f('from', 'From building', 'select', 'buildings'), f('to', 'To building', 'select', 'buildings'), f('minutes', 'Minimum minutes', 'number')],
    campusBuildingTravel: [f('from', 'From campus', 'select', 'campuses'), f('to', 'To building', 'select', 'buildings'), f('minutes', 'Minimum minutes', 'number')],
    instructors: [
      f('name', 'Name'),
      f('surname', 'Surname'),
      f('email', 'Email', 'email'),
      {...f('role', 'Staff role', 'select', STAFF_ROLES), default: 'Instructor'},
      f('faculty', 'Faculty', 'select', 'faculties'),
      f('department', 'Department', 'select', 'departmentCodes'),
      f('min', 'Min working hours per day', 'number'),
      f('max', 'Max working hours per day', 'number'),
      {...f('accessRoomType', 'Accessibility room type request', 'select', 'classroomTypes'), optional: true}
    ],
    classrooms: [
      f('code', 'Code'),
      f('name', 'Name'),
      f('capacity', 'Capacity', 'number'),
      f('type', 'Type', 'select', 'classroomTypes'),
      f('campus', 'Campus', 'select', 'campuses'),
      f('building', 'Building', 'select', 'buildings'),
      f('gap', 'Minimum minutes between classes', 'number'),
      {...f('examCapacity', 'Exam seats', 'number'), optional: true},
      {...f('equipment', 'Equipment (semicolon separated)', 'optional-text')}
    ],
    courses: [
      f('code', 'Course'),
      f('name', 'Course title'),
      {...f('scheduleStatus', 'In this semester’s schedule', 'select', ['On', 'Off']), default: 'On'},
      f('department', 'Department', 'select', 'departmentCodes'),
      {...f('patterns', 'Distribution of hours'), optional: true},
      {...f('credits', 'SU credit', 'number'), optional: true, step: 'any'},
      {...f('openStatus', 'Open status', 'select', ['Not specified', 'Planned', 'Open', 'Closed']), optional: true},
      {...f('doubleCodedCourse', 'Double coded course'), optional: true},
      {...f('specialApproval', 'Special approval', 'select', ['Not specified', 'Required', 'Not required']), optional: true},
      {...f('weeklyHours', 'Total hrs/week', 'number'), optional: true, step: 'any'},
      {...f('capacity', 'Capacity', 'number'), optional: true},
      {...f('plannedSections', 'Number of sections', 'number'), optional: true},
      {...f('sectionCapacity', 'Capacity of section', 'number'), optional: true},
      {...f('partOfTerm', 'Part of term'), optional: true},
      {...f('notes', 'Course notes'), optional: true},
      {...f('corequisites', 'Course corequisite relationship'), optional: true},
      {...f('instructorRequest', 'Instructors (faculty request)'), optional: true},
      {...f('classRequirements', 'Class requirements'), optional: true},
      {...f('correctionStatus', 'Correction status', 'select', ['Not specified', 'Pending review', 'Revision requested', 'Reviewed']), optional: true},
      {...f('roomRequest', 'Room (faculty request)'), optional: true},
      {...f('catalogEcts', 'Catalogue ECTS', 'number'), optional: true, step: 'any'}
    ],
    standardRules: [
      f('name', 'Rule name'),
      f('type', 'Rule type', 'select', ['Same Time', 'Different Time', 'Same Day', 'Different Day']),
      f('elements', 'Course / section elements (comma separated)'),
      {...f('enforcement', 'Constraint strength', 'select', ['Hard', 'Soft']), default: 'Hard'},
      {...f('importance', 'Soft importance (0–100)', 'number'), max: 100, default: 50},
      {...f('blockPolicy', 'Block overlap policy', 'select', BLOCK_POLICIES), optional: true, default: 'All-Pairs'}
    ],
    orderRules: [
      f('name', 'Rule name'),
      f('before', 'Before elements (comma separated)'),
      f('after', 'After elements (comma separated)'),
      {...f('enforcement', 'Constraint strength', 'select', ['Hard', 'Soft']), default: 'Hard'},
      {...f('importance', 'Soft importance (0–100)', 'number'), max: 100, default: 50}
    ],
    hardConstraints: [
      f('name', 'Constraint name'),
      f('scope', 'Applies to'),
      {...f('staffEmails', 'Teaching staff', 'select', 'staffEmails'), multiple: true, optional: true},
      f('requirement', 'Requirement / preference', 'textarea')
    ],
    softConstraints: [
      f('name', 'Constraint name'),
      f('scope', 'Applies to'),
      {...f('staffEmails', 'Teaching staff', 'select', 'staffEmails'), multiple: true, optional: true},
      f('requirement', 'Requirement / preference', 'textarea'),
      {...f('importance', 'Importance (0–100)', 'number'), max: 100, default: 50}
    ],
    sections: [
      f('name', 'Section name'),
      f('demand', 'Expected students', 'number'),
      {...f('teachingAssistant', 'Teaching assistant', 'select', 'teachingAssistantEmails'), optional: true},
      {...f('learningAssistant', 'Learning assistant', 'select', 'learningAssistantEmails'), optional: true},
      {...f('instructor', 'Lead instructor', 'select', 'instructorNames'), optional: true},
      {...f('staffPolicy', 'Staff conflict policy', 'select', STAFF_POLICIES), optional: true, default: 'Check Conflicts'},
      {...f('classroom', 'Classroom', 'select', 'classroomCodes'), optional: true},
      {...f('day', 'Day', 'select', DAY_UPPER), optional: true},
      {...f('start', 'Start time', 'time'), optional: true},
      {...f('end', 'End time', 'time'), optional: true},
      {...f('fromDate', 'First teaching date', 'date'), optional: true},
      {...f('toDate', 'Last teaching date', 'date'), optional: true}
    ],
    labs: [
      f('name', 'Lab / recitation name'),
      {...f('activityType', 'Activity type', 'select', ['Lab', 'Recitation']), optional: true, default: 'Lab'},
      {...f('teachingAssistant', 'Teaching assistant', 'select', 'teachingAssistantEmails'), optional: true},
      {...f('learningAssistant', 'Learning assistant', 'select', 'learningAssistantEmails'), optional: true},
      {...f('linkedSection', 'Linked lecture section', 'select', 'courseSections'), optional: true},
      {...f('instructor', 'Lead instructor', 'select', 'instructorNames'), optional: true},
      {...f('staffPolicy', 'Staff conflict policy', 'select', STAFF_POLICIES), optional: true, default: 'Check Conflicts'},
      {...f('classroom', 'Classroom', 'select', 'classroomCodes'), optional: true},
      f('demand', 'Expected students', 'number'),
      f('scheduleType', 'Schedule type', 'select', ['Weekly', 'Biweekly']),
      {...f('pattern', 'Pattern'), optional: true},
      {...f('day', 'Day', 'select', DAY_UPPER), optional: true},
      {...f('start', 'Start time', 'time'), optional: true},
      {...f('end', 'End time', 'time'), optional: true},
      {...f('fromDate', 'First teaching date', 'date'), optional: true},
      {...f('toDate', 'Last teaching date', 'date'), optional: true},
      {...f('weekAnchor', 'Week containing first biweekly meeting', 'date'), optional: true}
    ],
    exams: [
      f('course', 'Course', 'select', 'courseCodes'),
      f('type', 'Exam type', 'select', ['Midterm', 'Final']),
      {...f('duration', 'Duration (minutes)', 'number'), min: 1, default: 120},
      f('demand', 'Expected students', 'number'),
      {...f('preferredClassroomType', 'Preferred classroom type', 'select', 'classroomTypes'), optional: true},
      {...f('invigilator', 'Invigilator', 'select', 'staffEmails'), optional: true},
      {...f('date', 'Assigned date', 'date'), optional: true},
      {...f('start', 'Assigned start', 'time'), optional: true},
      {...f('end', 'Assigned end', 'time'), optional: true},
      {...f('classroom', 'Assigned classroom', 'select', 'classroomCodes'), optional: true},
      {...f('confirmedGroups', 'Confirmed student or cohort IDs (comma separated)'), optional: true},
      {...f('taCount', 'Teaching assistants (TAs)', 'number'), min: 0, optional: true},
      {...f('minGradingDays', 'Min grading days', 'number'), min: 0, optional: true},
      {...f('number', 'Midterm number', 'number'), min: 1, optional: true}
    ],
    examWindows: [
      f('type', 'Exam type', 'select', ['Midterm', 'Final']),
      f('date', 'Date', 'date'),
      f('start', 'Earliest start', 'time'),
      f('end', 'Latest finish', 'time')
    ],
    distributions: [
      f('term', 'Term', 'number'),
      f('department', 'Department', 'select', 'departmentCodes'),
      f('percentage', 'Percentage', 'number')
    ]
  };
  // Fix classrooms equipment optional spec type to 'text' with optional:true
  SCHEMAS.classrooms[8] = {...f('equipment', 'Equipment (semicolon separated)'), optional: true};

  const TITLES = {
    campuses: 'Campuses',
    buildings: 'Buildings',
    faculties: 'Faculties',
    departments: 'Departments',
    buildingScores: 'Score Building',
    classroomTypes: 'Classroom Types',
    courseTypes: 'Course Types',
    timeStructure: 'Time Structure',
    campusTravel: 'Campus to Campus',
    buildingTravel: 'Building to Building',
    campusBuildingTravel: 'Campus to Building',
    instructors: 'Teaching staff',
    classrooms: 'Classrooms',
    courses: 'Courses',
    standardRules: 'Standard Rules',
    orderRules: 'Order Rules',
    hardConstraints: 'Hard constraints',
    softConstraints: 'Soft constraints',
    sections: 'Sections',
    labs: 'Labs and recitations',
    distributions: 'Percentage Distribution of the Course by the Terms',
    exams: 'Exam',
    examWindows: 'Exam window'
  };

  const cloneObj = v => JSON.parse(JSON.stringify(v));
  const toMinutes = t => Number(t.slice(0, 2)) * 60 + Number(t.slice(3));
  const validClock = t => typeof t === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(t);
  const windowValid = (a, b) => validClock(a) && validClock(b) && a < b;
  const isScheduled = s => Boolean(s && DAY_UPPER.includes(s.day) && /^\d\d:\d\d$/.test(s.start || '') && /^\d\d:\d\d$/.test(s.end || '') && s.start < s.end);
  const staffRoleOf = p => p.role || 'Instructor';

  function teachingBlockCount(start, end) {
    if (!/^(?:[01]\d|2[0-3]):40$/.test(start || '') || !/^(?:[01]\d|2[0-3]):30$/.test(end || '')) return 0;
    const elapsed = toMinutes(end) - toMinutes(start);
    return [50, 110, 170].includes(elapsed) ? (elapsed + 10) / 60 : 0;
  }

  function normalizeWorkspace(workspace, {exampleCourses = []} = {}) {
    if (Array.isArray(workspace.instructors)) {
      workspace.instructors.forEach(person => {
        if (person && typeof person === 'object' && person.role === undefined) person.role = 'Instructor';
      });
    }
    if (Array.isArray(workspace.courses)) {
      workspace.courses.forEach(course => {
        if (!course || typeof course !== 'object') return;
        for (const key of ['sections', 'labs']) {
          if (Array.isArray(course[key])) {
            course[key].forEach(session => {
              if (!session || typeof session !== 'object') return;
              if (session.teachingAssistant === undefined) session.teachingAssistant = '';
              if (session.learningAssistant === undefined) session.learningAssistant = '';
            });
          }
        }
      });
    }
    if (workspace.exams === undefined) workspace.exams = [];
    if (workspace.examWindows === undefined) workspace.examWindows = [];
    if (Array.isArray(workspace.exams)) {
      workspace.exams.forEach(exam => {
        if (!exam || typeof exam !== 'object' || Array.isArray(exam) || exam.duration !== undefined) return;
        exam.duration = typeof exam.start === 'string' && typeof exam.end === 'string' && exam.start && exam.end
          ? toMinutes(exam.end) - toMinutes(exam.start)
          : 120;
      });
    }
    for (const key of ['hardConstraints', 'softConstraints']) {
      if (workspace[key] === undefined) workspace[key] = cloneObj(DEFAULT_PLANNING_RULES[key]);
      if (Array.isArray(workspace[key])) {
        workspace[key].forEach(rule => {
          if (!rule || typeof rule !== 'object') return;
          delete rule.source;
          if (key === 'softConstraints' && rule.importance === undefined) rule.importance = 50;
        });
      }
    }
    for (const key of ['standardRules', 'orderRules']) {
      if (Array.isArray(workspace[key])) {
        workspace[key].forEach(rule => {
          if (!rule || typeof rule !== 'object') return;
          if (rule.enforcement === undefined) rule.enforcement = 'Hard';
          if (rule.importance === undefined) rule.importance = 50;
        });
      }
    }
    const exampleByCode = new Map((exampleCourses || []).map(c => [c.code, c]));
    if (Array.isArray(workspace.courses)) {
      workspace.courses.forEach(course => {
        if (!course || typeof course !== 'object') return;
        if (course.scheduleStatus === undefined) course.scheduleStatus = 'On';
        const ref = exampleByCode.get(course.code);
        INTAKE_FIELD_KEYS.forEach(k => {
          if (course[k] === undefined) course[k] = ref?.[k] ?? '';
        });
      });
    }
    return workspace;
  }

  function optionsFor(ws, source, parent) {
    if (Array.isArray(source)) return source;
    if (source === 'courseSections') return (ws.courses[parent]?.sections || []).map(r => r.name);
    if (source === 'departmentCodes') return ws.departments.map(r => r.abbreviation);
    if (source === 'instructorNames') return ws.instructors.map(r => r.name + ' ' + r.surname);
    if (source === 'classroomCodes') return ws.classrooms.map(r => r.code);
    if (source === 'courseCodes') return ws.courses.map(r => r.code);
    if (source === 'staffEmails') return ws.instructors.map(r => r.email);
    if (source === 'teachingAssistantEmails') return ws.instructors.filter(p => staffRoleOf(p) === 'Teaching Assistant').map(p => p.email);
    if (source === 'learningAssistantEmails') return ws.instructors.filter(p => staffRoleOf(p) === 'Learning Assistant').map(p => p.email);
    return (ws[source] || []).map(r => r.name);
  }

  function recordIdentity(key, record) {
    if (key === 'instructors') return record.email;
    if (key === 'departments') return record.abbreviation;
    return record.code || record.name;
  }

  function meetingValidation(ws, record, enforceBlocks) {
    if (record.additionalMeetings !== undefined && !Array.isArray(record.additionalMeetings)) return 'Additional meetings must be a list.';
    const meetings = record.additionalMeetings || [];
    if ([record, ...meetings].some(m => m && m.blocks !== undefined && m.blocks !== null && !(Number.isInteger(m.blocks) && m.blocks >= 0))) return 'The number of teaching blocks must be a whole number.';
    for (const meeting of meetings) {
      if (meeting?.blocks > 0 && !meeting.day && !meeting.start && !meeting.end && !meeting.classroom) continue;
      if (!meeting || !isScheduled(meeting) || !windowValid(meeting.start, meeting.end)) return 'Each additional meeting needs a valid day, start time, and end time.';
      if (!(record.sourceType && !meeting.classroom) && !ws.classrooms.some(room => room.code === meeting.classroom)) return 'Choose an existing classroom for each additional meeting.';
      if (meeting.fixedTime !== undefined && typeof meeting.fixedTime !== 'boolean') return 'A meeting time lock must be true or false.';
    }
    if (enforceBlocks && [record, ...meetings].some(meeting => isScheduled(meeting) && !teachingBlockCount(meeting.start, meeting.end) && !(record.sourceType && meeting.blocks === 4 && meeting.start.endsWith(':40') && toMinutes(meeting.end) - toMinutes(meeting.start) === 230))) {
      return 'Meetings must follow the configured teaching blocks.';
    }
    if (enforceBlocks) {
      const scheduled = [record, ...meetings].filter(isScheduled);
      if (scheduled.some((meeting, index) => scheduled.slice(index + 1).some(other => meeting.day === other.day && meeting.start < other.end && other.start < meeting.end))) {
        return 'Meetings of the same section or lab must have separate times.';
      }
    }
    return '';
  }

  function validateRecord(ws, record, key, parent) {
    if (key === 'instructors' && record.min > record.max) return 'Minimum working hours must not exceed maximum.';
    if (key === 'distributions' && record.percentage > 100) return 'Percentage must be between 0 and 100.';
    if (key === 'timeStructure' && record.start >= record.end) return 'End time must be later than start time.';
    if (key === 'classrooms' && !ws.buildings.some(b => b.name === record.building && b.campus === record.campus)) return 'Choose a building belonging to the selected campus.';

    for (const spec of SCHEMAS[key]) {
      const value = record[spec.key];
      if (spec.multiple) {
        if (spec.optional && value === undefined) continue;
        const allowed = new Set(optionsFor(ws, spec.options));
        if (!Array.isArray(value) || new Set(value).size !== value.length || value.some(item => !allowed.has(item))) {
          return `Choose existing ${spec.label.toLowerCase()} without duplicates.`;
        }
        continue;
      }
      if (spec.optional && (value === undefined || value === '')) continue;
      if (spec.type === 'number' && (!(spec.step === 'any' ? Number.isFinite(value) : Number.isInteger(value)) || value < 0)) {
        return `${spec.label} must be a nonnegative ${spec.step === 'any' ? 'number' : 'whole number'}.`;
      }
      if (spec.type !== 'number' && (typeof value !== 'string' || !value.trim())) return `${spec.label} is required.`;
      // An imported class keeps its second and third teacher in the assistant fields.
      if (spec.type === 'select' && !optionsFor(ws, record.sourceType && /AssistantEmails$/.test(spec.options) ? 'staffEmails' : spec.options, parent).includes(value)) return `Choose an existing ${spec.label.toLowerCase()}.`;
      if (spec.type === 'time' && !validClock(value)) return `${spec.label} must be a valid time.`;
      if (spec.type === 'email' && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) return 'Enter a valid email address.';
    }

    if (key === 'instructors' && !ws.departments.some(d => d.abbreviation === record.department && d.faculty === record.faculty)) return 'Choose a department belonging to the selected faculty.';
    if (key === 'instructors' && record.max > 24) return 'Working hours per day cannot exceed 24.';
    if (key === 'classrooms' && record.capacity < 1) return 'Classroom capacity must be at least 1.';
    if (key === 'distributions' && record.term < 1) return 'Term must be at least 1.';

    if (['sections', 'labs'].includes(key)) {
      for (const dk of ['fromDate', 'toDate', 'weekAnchor']) {
        if (record[dk]) {
          const d = new Date(record[dk] + 'T00:00:00Z');
          if (!Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== record[dk] || record[dk].startsWith('0000')) return 'Enter valid teaching dates.';
        }
      }
      if (['equipment', 'pattern', 'codes', 'sourceType'].some(k => record[k] !== undefined && record[k] !== null && typeof record[k] !== 'string')) return 'Equipment, pattern, course codes and source type must be text.';
      if (record.fromDate && record.toDate && record.fromDate > record.toDate) return 'The first teaching date must precede the last.';
      const time = [record.day, record.start, record.end];
      if (time.some(Boolean) && !time.every(Boolean)) return 'Enter the day, start, and end together, or leave them blank.';
      if (time.every(Boolean) && record.start >= record.end) return 'End time must be later than start time.';
      if ((time.every(Boolean) || record.additionalMeetings?.length) && !record.instructor && !record.sourceType) return 'Choose an instructor before assigning meeting times.';
      if (time.every(Boolean) && !record.classroom && !record.sourceType) return 'Choose a classroom for the first meeting.';
      if ([record.teachingAssistant, record.learningAssistant].every(Boolean) && record.teachingAssistant === record.learningAssistant) {
        return 'Choose different staff members for the teaching and learning assistant roles.';
      }
    }

    if (key === 'exams' || key === 'examWindows') {
      if (key === 'exams') {
        if (!Number.isInteger(record.duration) || record.duration < 1 || record.duration >= 1440) return 'Duration must be between 1 and 1,439 minutes.';
        if (record.demand < 1) return 'Expected students must be at least 1.';
        if (record.sourceExam !== undefined && record.sourceExam !== null && typeof record.sourceExam !== 'string') return 'The source exam must be text.';
        if (record.gradingLoad !== undefined && record.gradingLoad !== null && record.gradingLoad !== '' && !(Number.isFinite(record.gradingLoad) && record.gradingLoad >= 0)) return 'The grading load must be a nonnegative number.';
        if (record.extraRooms !== undefined && (!Array.isArray(record.extraRooms) || new Set(record.extraRooms).size !== record.extraRooms.length || record.extraRooms.some(code => !record.classroom || code === record.classroom || !ws.classrooms.some(room => room.code === code)))) {
          return 'Choose distinct existing rooms for the sitting.';
        }
        if (record.roomDetails !== undefined) {
          if (!Array.isArray(record.roomDetails)) return 'Room coverage must be a list.';
          const seen = new Set(), staff = new Set([record.invigilator]);
          for (const detail of record.roomDetails) {
            if (!detail || ![record.classroom, ...(record.extraRooms || [])].includes(detail.room) || seen.has(detail.room) || typeof detail.range !== 'string' || detail.range.length > 100) {
              return 'Enter a single coverage entry for each assigned room.';
            }
            if (detail.staff && (detail.room === record.classroom || staff.has(detail.staff) || !ws.instructors.some(p => p.email === detail.staff))) {
              return 'Choose a different staff member for each exam room.';
            }
            seen.add(detail.room);
            if (detail.staff) staff.add(detail.staff);
          }
        }
        const assignment = [record.date, record.start, record.end, record.classroom];
        if (assignment.every(value => !value)) return '';
        if (!assignment.every(Boolean)) return 'Enter the date, start, end, and classroom together, or leave them all blank for allocation.';
      }
      const d = new Date(record.date + 'T00:00:00Z');
      if (!/^\d{4}-\d{2}-\d{2}$/.test(record.date) || !Number.isFinite(d.getTime()) || d.toISOString().slice(0, 10) !== record.date || record.date.startsWith('0000')) {
        return 'Enter a valid exam date.';
      }
      if (record.start >= record.end) return 'End time must be later than start time.';
      if (key === 'exams' && toMinutes(record.end) - toMinutes(record.start) !== record.duration) return 'Assigned start and end must match the exam duration.';
    }

    if (['standardRules', 'orderRules'].includes(key)) {
      const known = ws.courses.flatMap(c => [c.code, ...c.sections.map(s => s.name), ...c.labs.map(s => s.name)]);
      for (const prop of key === 'standardRules' ? ['elements'] : ['before', 'after']) {
        const tokens = record[prop].split(',').map(v => v.trim());
        if (tokens.some(v => !known.includes(v))) return 'Use existing course or section names, separated by commas.';
      }
    }

    if (key === 'courses' && record.plannedSections !== '' && record.plannedSections !== undefined && record.plannedSections < 1) {
      return 'Number of sections must be at least 1, or left blank until confirmed.';
    }
    if (['softConstraints', 'standardRules', 'orderRules'].includes(key) && (!Number.isInteger(record.importance) || record.importance < 0 || record.importance > 100)) {
      return 'Importance must be a whole number between 0 and 100.';
    }
    return '';
  }

  function validateWorkspaceImport(input, options = {}) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new Error('Expected a JSON workspace object.');
    }
    const candidate = normalizeWorkspace(cloneObj(input), options);
    const expected = [...WORKSPACE_TABLE_KEYS];
    for (const key of expected) {
      if (!Array.isArray(candidate[key])) throw new Error(`Missing ${key} table.`);
      if (candidate[key].length > 10000) throw new Error('A table exceeds the 10,000 record import limit.');
    }
    const checkRows = (key, rows, parent) => {
      const unique = new Set();
      rows.forEach(r => {
        if (!r || typeof r !== 'object' || Array.isArray(r)) throw new Error(`Invalid ${key} record.`);
        if (['sections', 'labs'].includes(key) && r.fixedTime !== undefined && typeof r.fixedTime !== 'boolean') {
          throw new Error('Fixed time must be true or false.');
        }
        if (['sections', 'labs'].includes(key)) {
          const meetingProblem = meetingValidation(candidate, r, false);
          if (meetingProblem) throw new Error(`${TITLES[key]}: ${meetingProblem}`);
        }
        for (const spec of SCHEMAS[key]) {
          if (spec.multiple) continue;
          if (spec.optional && (r[spec.key] === undefined || r[spec.key] === '')) continue;
          if (spec.type === 'number' && (!(spec.step === 'any' ? Number.isFinite(r[spec.key]) : Number.isInteger(r[spec.key])) || r[spec.key] < 0)) {
            throw new Error(`Invalid ${key}: ${spec.label}.`);
          }
          if (spec.type !== 'number' && typeof r[spec.key] !== 'string') {
            throw new Error(`Invalid ${key}: ${spec.label}.`);
          }
        }
        const problem = validateRecord(candidate, r, key, parent);
        if (problem) throw new Error(`${TITLES[key]}: ${problem}`);
        const identity = recordIdentity(key, r);
        if (identity) {
          if (unique.has(identity)) throw new Error(`Duplicate ${key}: ${identity}`);
          unique.add(identity);
        }
        // Sections name their lead instructor by full name, so two people may not share one.
        if (key === 'instructors') {
          const fullName = 'name:' + r.name + ' ' + r.surname;
          if (unique.has(fullName)) throw new Error(`Duplicate instructors: two people are named ${r.name} ${r.surname}`);
          unique.add(fullName);
        }
        if (r.availability !== undefined) {
          if (!r.availability || typeof r.availability !== 'object' || Array.isArray(r.availability)) {
            throw new Error('Invalid availability calendar.');
          }
          for (const [slot, state] of Object.entries(r.availability)) {
            if (!/^[0-6]-([0-9]|1[0-9]|2[0-3])$/.test(slot) || !['Available', 'Preferred', 'Unavailable'].includes(state)) {
              throw new Error('Invalid availability cell.');
            }
          }
        }
      });
    };

    candidate.courses.forEach(c => {
      for (const key of ['sections', 'labs', 'distributions']) {
        if (!Array.isArray(c[key]) || c[key].length > 10000) throw new Error(`Invalid course ${key}.`);
      }
    });
    for (const key of expected) checkRows(key, candidate[key]);
    candidate.courses.forEach((c, parent) => ['sections', 'labs', 'distributions'].forEach(key => checkRows(key, c[key], parent)));

    if (candidate.modelInputs !== undefined) {
      const mi = candidate.modelInputs;
      const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
      const validIsoDate = v => {
        if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(v) || v.startsWith('0000')) return false;
        const d = new Date(v + 'T00:00:00Z');
        return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === v;
      };
      if (!isObj(mi)) throw new Error('Invalid workbook inputs.');
      // The numbers of the university, as prototype/university.py writes them at an import.
      if (mi.university !== undefined) {
        const u = mi.university, rules = isObj(u) ? u.rules ?? {} : {};
        const whole = (key, low, high) => rules[key] === undefined || (Number.isInteger(rules[key]) && rules[key] >= low && rules[key] <= high);
        const first = isObj(u) && Array.isArray(u.days) ? DAYS.indexOf(u.days[0]) : 0;
        const place = isObj(u) && Array.isArray(u.days) ? u.days.map(day => (DAYS.includes(day) ? (DAYS.indexOf(day) - first + 7) % 7 : -1)) : [0];
        if (
          !isObj(u) || !isObj(rules) || !isObj(u.rules ?? {}) || u.rules === null ||
          Object.keys(u).some(key => !['name', 'campus', 'days', 'rules'].includes(key)) ||
          ['name', 'campus'].some(key => u[key] !== undefined && (typeof u[key] !== 'string' || !u[key].trim())) ||
          (u.days !== undefined && !Array.isArray(u.days)) || !place.length || place.some((at, i) => at < 0 || (i && at <= place[i - 1])) ||
          Object.keys(rules).some(key => !['block_minutes', 'max_break_minutes', 'morning_until', 'short_break_minutes', 'exams_per_group_per_day', 'finals_days', 'midterm_gap_days'].includes(key)) ||
          !whole('block_minutes', 5, 480) || !whole('max_break_minutes', 0, 240) || !whole('short_break_minutes', 0, 1440) || !whole('exams_per_group_per_day', 1, 20) || !whole('finals_days', 1, 60) || !whole('midterm_gap_days', 1, 200) ||
          (rules.max_break_minutes ?? 10) >= (rules.block_minutes ?? 60) || (rules.morning_until !== undefined && !validClock(rules.morning_until))
        ) {
          throw new Error('Invalid university settings.');
        }
      }
      for (const side of ['course', 'exam']) {
        if (mi[side] === undefined) continue;
        if (!isObj(mi[side])) throw new Error('Invalid workbook inputs.');
        if (mi[side].tables !== undefined) {
          if (!isObj(mi[side].tables)) throw new Error('Invalid workbook tables.');
          for (const [name, rows] of Object.entries(mi[side].tables)) {
            if (!Array.isArray(rows) || rows.some(row => !isObj(row))) throw new Error('Invalid workbook tables.');
            const needed = TABLE_COLUMNS[name] || [];
            if (rows.some(row => needed.some(column => row[column] === undefined || row[column] === null))) {
              throw new Error(`Invalid workbook tables: every ${name} row needs ${needed.join(', ')}.`);
            }
          }
        }
      }
      if (mi.course?.blockPolicies !== undefined) {
        if (!isObj(mi.course.blockPolicies) || Object.values(mi.course.blockPolicies).some(p => !BLOCK_POLICIES.includes(p))) {
          throw new Error('Invalid academic block policies.');
        }
      }
      if (mi.course?.blockWeights !== undefined) {
        if (!isObj(mi.course.blockWeights) || Object.values(mi.course.blockWeights).some(w => !Number.isInteger(w) || w < 0 || w > 100)) {
          throw new Error('Invalid academic block weights.');
        }
      }
      if (mi.course?.clashWeights !== undefined) {
        if (
          !Array.isArray(mi.course.clashWeights) ||
          mi.course.clashWeights.length > 50000 ||
          mi.course.clashWeights.some(
            item =>
              !isObj(item) ||
              typeof item.courseA !== 'string' ||
              !item.courseA.trim() ||
              typeof item.courseB !== 'string' ||
              !item.courseB.trim() ||
              item.courseA === item.courseB ||
              !Number.isInteger(item.weight) ||
              item.weight < 0 ||
              item.weight > 100
          )
        ) {
          throw new Error('Invalid course clash weights.');
        }
      }
      if (mi.exam?.gradingDeadline !== undefined && mi.exam.gradingDeadline !== '' && !validIsoDate(mi.exam.gradingDeadline)) {
        throw new Error('Invalid exam grading deadline.');
      }
      if (
        mi.exam?.maxGradingLoad !== undefined &&
        mi.exam.maxGradingLoad !== '' &&
        (typeof mi.exam.maxGradingLoad !== 'number' || !Number.isFinite(mi.exam.maxGradingLoad) || mi.exam.maxGradingLoad <= 0)
      ) {
        throw new Error('Invalid maximum grading load.');
      }
      if (mi.confirmedExamGroups !== undefined) {
        if (
          !isObj(mi.confirmedExamGroups) ||
          Object.values(mi.confirmedExamGroups).some(list => !Array.isArray(list) || list.some(id => typeof id !== 'string'))
        ) {
          throw new Error('Invalid confirmed exam groups.');
        }
      }
      expected.push('modelInputs');
    }
    return Object.fromEntries(expected.map(key => [key, candidate[key]]));
  }

  const exported = {
    WORKSPACE_TABLE_KEYS,
    STAFF_POLICIES,
    BLOCK_POLICIES,
    SCHEMAS,
    TITLES,
    normalizeWorkspace,
    validateRecord,
    validateWorkspaceImport
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  }
  root.WorkspaceSchema = exported;
})(typeof globalThis !== 'undefined' ? globalThis : window);
