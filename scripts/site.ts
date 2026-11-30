import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from '../server/database';
import { feedbackHandler } from '../server/feedback';

const assets: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};
import { plannerHandler } from '../server/planner';
export function site(
  db: Database,
  secret: string,
  deliver?: (email: string, code: string) => void,
  operatorKey?: string,
  requireSignIn = false,
) {
  const planner = plannerHandler(() => db, deliver, operatorKey, requireSignIn);
  const feedback = feedbackHandler(
    () => db,
    () => secret,
  );
  return createServer(async (req, res) => {
    if (!/^(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?$/i.test(req.headers.host || '')) {
      res.writeHead(403).end();
      return;
    }
    const pathname = (req.url || '/').split('?')[0];
    if (pathname === '/api/health') {
      res
        .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ application: 'Defterdar', mode: 'local' }));
      return;
    }
    if (pathname === '/api/planner') return planner(req, res);
    if (pathname === '/api/feedback') return feedback(req, res);
    const filename = pathname === '/' ? 'index.html' : pathname.slice(1);
    const type = assets[path.extname(filename)];
    if (!['GET', 'HEAD'].includes(req.method || '') || !/^[\w.-]+$/.test(filename) || !type) {
      res.writeHead(404).end();
      return;
    }
    try {
      const body = await readFile(path.join(__dirname, '../frontend', filename));
      res.writeHead(200, { 'content-type': type, 'x-content-type-options': 'nosniff' });
      res.end(req.method === 'HEAD' ? undefined : body);
    } catch {
      res.writeHead(404).end();
    }
  });
}
