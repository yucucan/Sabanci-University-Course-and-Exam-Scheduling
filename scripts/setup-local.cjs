const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

function run(executable, args) {
  const result = spawnSync(executable, args, { stdio: 'inherit' });
  if (result.error) throw result.error;
  if (result.status !== 0) throw Error(executable + ' exited with status ' + result.status);
}

try {
  if (Number(process.versions.node.split('.')[0]) < 24)
    throw Error('Install Node.js 24 or newer and rerun setup.');
  const win = process.platform === 'win32';
  const envPython = path.resolve('.venv', win ? 'Scripts/python.exe' : 'bin/python');
  if (!fs.existsSync(envPython)) {
    const candidates = process.env.PYTHON_BIN
      ? [[process.env.PYTHON_BIN, []]]
      : win
        ? [
            ['py', ['-3']],
            ['python', []],
          ]
        : [['python3', []]];
    const chosen = candidates.find(
      ([bin, args]) =>
        spawnSync(bin, [...args, '-c', 'import sys; sys.exit(int(sys.version_info < (3,11)))']).status === 0,
    );
    if (!chosen) throw Error('Install Python 3.11 or newer with the venv module, or set PYTHON_BIN.');
    run(chosen[0], [...chosen[1], '-m', 'venv', '.venv']);
  }
  run(envPython, ['-m', 'pip', 'install', '-r', 'prototype/requirements.txt', '-r', 'verification/requirements.txt']);
  // Run through npm (npm run setup:local) npm_execpath points at npm's script; run directly, use npm itself.
  if (process.env.npm_execpath) run(process.execPath, [process.env.npm_execpath, 'ci']);
  else {
    const result = spawnSync(win ? 'npm.cmd' : 'npm', ['ci'], { stdio: 'inherit', shell: win });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error('npm ci exited with status ' + result.status);
  }
  // Build the React pages (frontend/src -> frontend/build); npm start also rebuilds them.
  if (process.env.npm_execpath) run(process.execPath, [process.env.npm_execpath, 'run', 'build']);
  else {
    const result = spawnSync(win ? 'npm.cmd' : 'npm', ['run', 'build'], { stdio: 'inherit', shell: win });
    if (result.error) throw result.error;
    if (result.status !== 0) throw Error('npm run build exited with status ' + result.status);
  }
  console.log('Setup complete. Run npm start and open http://127.0.0.1:3000/#semesters');
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
