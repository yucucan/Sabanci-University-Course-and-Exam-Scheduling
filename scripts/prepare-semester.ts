import { readFile, writeFile, mkdir, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { calculate } from './worker';
import { checked, emptyWorkspace } from '../server/workspace-state';

async function main() {
  const files = process.argv.slice(2);
  if (!files.length) throw Error('Pass the paths of the course and/or exam workbooks.');
  const hash = createHash('sha256');
  let state = emptyWorkspace();
  for (const file of files) {
    if ((await stat(file)).size > 2_000_000)
      throw Error(path.basename(file) + ' exceeds the 2 MB workbook limit.');
    const bytes = await readFile(file);
    hash.update(bytes);
    const result = await calculate(
      { kind: 'import', settings: {}, state, upload: bytes.toString('base64') },
      AbortSignal.timeout(60_000),
    );
    state = checked(result.candidate);
    console.log(path.basename(file), result.metrics);
  }
  const folder = path.resolve('local-imports');
  await mkdir(folder, { recursive: true, mode: 0o700 });
  const file = path.join(folder, 'semester-' + hash.digest('hex').slice(0, 12) + '.json');
  try {
    await writeFile(file, JSON.stringify(state), { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
    checked(JSON.parse(await readFile(file, 'utf8')));
  }
  console.log('Choose this file when creating the semester:', file);
}
main().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
