import fs from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { Problem } from './planner-auth';
import type { Course, Workspace } from '../shared/workspace';

// Any record or nested value while merging (mergeState walks the workspace generically).
type Row = Record<string, any>;

const workspaceSchema = require(path.resolve(process.cwd(), 'frontend/workspace-schema.js')) as {
  WORKSPACE_TABLE_KEYS: string[];
  validateWorkspaceImport: (input: unknown, options?: { exampleCourses?: Course[] }) => Workspace;
};

let cachedExampleCourses: Course[] | undefined;
function getExampleCourses(): Course[] {
  if (!cachedExampleCourses) {
    const root = path.resolve(process.cwd(), 'frontend');
    const sandbox: Record<string, any> = { window: {} };
    sandbox.globalThis = sandbox;
    const ctx = createContext(sandbox);
    for (const name of ['catalog.js', 'sabanci.js']) {
      runInContext(fs.readFileSync(path.join(root, name), 'utf8'), ctx, { filename: name });
    }
    cachedExampleCourses = Array.isArray(sandbox.window?.EXAMPLE_DATA?.courses)
      ? sandbox.window.EXAMPLE_DATA.courses
      : [];
  }
  return cachedExampleCourses!;
}

export function emptyWorkspace(): Workspace {
  return Object.fromEntries(workspaceSchema.WORKSPACE_TABLE_KEYS.map((k) => [k, []])) as unknown as Workspace;
}

// PostgreSQL cannot store a NUL character or half of a surrogate pair.
export const storable = (text: string) => !text.includes('\0') && !/\p{Surrogate}/u.test(text);
function assertStorable(value: unknown): void {
  if (typeof value === 'string') {
    if (!storable(value)) throw Error('A text contains an invalid character: ' + JSON.stringify(value.slice(0, 60)));
  } else if (value && typeof value === 'object')
    for (const [key, item] of Object.entries(value)) {
      assertStorable(key);
      assertStorable(item);
    }
}

export function checked(input: unknown): Workspace {
  try {
    assertStorable(input);
    const state = JSON.parse(
      JSON.stringify(
        workspaceSchema.validateWorkspaceImport(input, { exampleCourses: getExampleCourses() }),
      ),
    );
    const used = new Set<string>();
    function identify(rows: Row[]) {
      for (const row of rows) {
        row._id ??= randomUUID();
        if (
          typeof row._id !== 'string' ||
          !/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(row._id) ||
          used.has(row._id)
        )
          throw Error('Duplicate or invalid record ID.');
        used.add(row._id);
      }
    }
    for (const rows of Object.values(state)) if (Array.isArray(rows)) identify(rows);
    for (const c of state.courses) for (const rows of [c.sections, c.labs, c.distributions]) identify(rows);
    return state;
  } catch (e) {
    throw new Problem(422, e instanceof Error ? e.message : String(e));
  }
}

// Rebase unrelated records. Report overlapping changes explicitly, including delete versus edit.
// Records are matched by _id at every level, so two planners can edit different sections of one
// course, and objects such as modelInputs merge key by key.
export function mergeState(base: Workspace, edited: Workspace, current: Workspace): Workspace {
  for (const value of [base, edited, current])
    if (!isObject(value)) throw new Problem(422, 'Expected a workspace object.');
  return mergeValue(base, edited, current, 'the workspace') as Workspace;
}
const isObject = (value: unknown): value is Row =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);
const isRowList = (value: unknown): value is Row[] => Array.isArray(value) && value.every(isObject);
const isRows = (value: unknown): value is Row[] =>
  Array.isArray(value) && value.every((row) => isObject(row) && typeof row._id === 'string');
// Where a class or exam is: one decision, so two different moves of it are a conflict, never a mix of both.
const PLACE = ['day', 'date', 'start', 'end', 'classroom', 'extraRooms'];
const place = (row: Row): unknown[] => [
  ...PLACE.map((key) => row[key] ?? null),
  // The other meetings of the class are part of the same decision.
  isRowList(row.additionalMeetings) ? row.additionalMeetings.map(place) : null,
];
/** An exam whose proctors do not fit its rooms: one named for a room it is not in, or twice. */
const strayProctor = (exam: Row): boolean => {
  if (!isRowList(exam.roomDetails) || !Array.isArray(exam.extraRooms)) return false;
  const rooms = [exam.classroom, ...exam.extraRooms];
  const staff = [exam.invigilator, ...exam.roomDetails.map((row) => row.staff)].filter(Boolean);
  return new Set(staff).size < staff.length || exam.roomDetails.some((row) => !rooms.includes(row.room));
};
function mergeValue(base: unknown, edited: unknown, current: unknown, where: string): unknown {
  if (equal(base, edited)) return current;
  if (equal(base, current) || equal(current, edited)) return edited;
  if (isRows(base) && isRows(edited) && isRows(current)) return mergeRows(base, edited, current, where);
  if (isObject(base) && isObject(edited) && isObject(current)) {
    const [was, mine, theirs] = [base, edited, current].map(place);
    if (!equal(was, mine) && !equal(was, theirs) && !equal(mine, theirs))
      throw new Problem(409, 'Another planner changed ' + where + '. Your draft is available to export.');
    const result: Row = { ...current };
    for (const key of new Set([...Object.keys(base), ...Object.keys(edited), ...Object.keys(current)])) {
      const value = mergeValue(base[key], edited[key], current[key], key);
      if (value === undefined) delete result[key];
      else result[key] = value;
    }
    if (strayProctor(result) && !strayProctor(edited) && !strayProctor(current))
      throw new Problem(409, 'Another planner changed ' + where + '. Your draft is available to export.');
    return result;
  }
  throw new Problem(409, 'Another planner changed ' + where + '. Your draft is available to export.');
}
function mergeRows(base: Row[], edited: Row[], current: Row[], where: string): Row[] {
  const [old, local, remote] = [base, edited, current].map((rows) => {
    const byId = new Map<string, Row>();
    for (const row of rows) {
      if (byId.has(row._id)) throw new Problem(422, 'Duplicate or invalid record ID.');
      byId.set(row._id, row);
    }
    return byId;
  });
  const merged = new Map(remote);
  for (const id of new Set([...old.keys(), ...local.keys()])) {
    const o = old.get(id),
      l = local.get(id),
      r = remote.get(id);
    if (equal(o, l)) continue;
    let value: Row | undefined;
    if (equal(o, r) || equal(l, r)) value = l;
    else if (o && l && r) value = mergeValue(o, l, r, where) as Row;
    else throw new Problem(409, 'Concurrent edit in ' + where + '. Your draft is available to export.');
    if (value === undefined) merged.delete(id);
    else merged.set(id, value);
  }
  // Keep a reordering (for example soft constraint priorities) unless the other planner reordered too.
  const order = (rows: Row[]) => rows.map((row) => row._id).filter((id) => merged.has(id));
  const reorderedHere = !equal(order(base), order(edited).filter((id) => old.has(id)));
  const reorderedThere = !equal(order(base), order(current).filter((id) => old.has(id)));
  if (reorderedHere && !reorderedThere) {
    const ids = [...order(edited), ...[...merged.keys()].filter((id) => !local.has(id))];
    return ids.map((id) => merged.get(id)!);
  }
  return [...merged.values()];
}
