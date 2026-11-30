import { readFile } from 'node:fs/promises';
import path from 'node:path';

export function operatorFile(port: number) {
  return path.resolve('.local-runtime', 'operator-' + port + '.key');
}
async function main() {
  const email = process.argv[2];
  if (!email) throw Error('Use npm run local:code -- your-email@example.com');
  const port = Number(process.env.PORT || 3000);
  const key = await readFile(operatorFile(port), 'utf8').catch(() => {
    throw Error('Start the local app first, then run this command from the same project folder.');
  });
  const response = await fetch('http://127.0.0.1:' + port + '/api/planner', {
    method: 'POST',
    redirect: 'error',
    headers: { 'content-type': 'application/json', 'x-local-operator': key },
    body: JSON.stringify({ action: 'login', email }),
  });
  const value = await response.json();
  if (!response.ok || !value.localCode)
    throw Error(value.error || 'The local app could not issue a terminal sign-in code.');
  console.log('Enter this code for ' + email + ' in Shared semesters: ' + value.localCode);
}
if (require.main === module)
  main().catch((e) => {
    console.error(e.message);
    process.exitCode = 1;
  });
