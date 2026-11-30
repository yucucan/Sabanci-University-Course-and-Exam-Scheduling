import fs from 'node:fs';
import { runInContext } from 'node:vm';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual as equal } from 'node:util';
import { Problem } from './planner-auth';

type Row = Record<string, any>;
let check: ((state: unknown) => Row) | undefined;
let tableNames: string[] = [];
function initializeSchema() {
  if (!check) {
    const root = path.resolve(process.cwd(), 'frontend');
    const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
    const { JSDOM } = require('jsdom');
    const dom = new JSDOM(html, { url: 'http://localhost/#help', runScripts: 'outside-only' });
    for (const [, name] of html.matchAll(/<script src="([\w.-]+\.js)"/g)) {
      if (name !== 'shared.js')
        runInContext(fs.readFileSync(path.join(root, name), 'utf8'), dom.getInternalVMContext(), {
          filename: name,
        });
    }
    check = runInContext('(candidate)=>validateImport(candidate)', dom.getInternalVMContext());
    tableNames = Array.from(runInContext('Object.keys(window.EXAMPLE_DATA)', dom.getInternalVMContext()));
  }
}
export function emptyWorkspace(): Row {
  initializeSchema();
  return Object.fromEntries(tableNames.map((k) => [k, []]));
}
export function checked(input: unknown): Row {
  initializeSchema();
  try {
    const state = JSON.parse(JSON.stringify(check!(input)));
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
export function mergeState(base: Row, edited: Row, current: Row): Row {
  const result: Row = { ...current };
  for (const key of new Set([...Object.keys(base), ...Object.keys(edited)])) {
    if (equal(base[key], edited[key])) continue;
    if (equal(base[key], current[key]) || equal(current[key], edited[key])) {
      if (Object.hasOwn(edited, key)) result[key] = edited[key];
      else delete result[key];
      continue;
    }
    const arrays = [base[key], edited[key], current[key]];
    if (!arrays.every((rows) => Array.isArray(rows) && rows.every((row) => row?._id)))
      throw new Problem(409, 'Another planner changed ' + key + '. Your draft is available to export.');
    const [old, local, remote] = arrays.map((rows) => new Map<string, Row>(rows.map((r: Row) => [r._id, r])));
    for (const id of new Set([...old.keys(), ...local.keys()])) {
      if (equal(old.get(id), local.get(id))) continue;
      if (!equal(old.get(id), remote.get(id)) && !equal(local.get(id), remote.get(id)))
        throw new Problem(409, 'Concurrent edit in ' + key + '. Your draft is available to export.');
      if (local.has(id)) remote.set(id, local.get(id)!);
      else remote.delete(id);
    }
    result[key] = [...remote.values()];
  }
  return result;
}
