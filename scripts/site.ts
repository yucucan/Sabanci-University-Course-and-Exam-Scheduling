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
  '.map': 'application/json',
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
    const [pathname, rawQuery = ''] = (req.url || '/').split('?');
    if (pathname === '/api/health') {
      res
        .writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' })
        .end(JSON.stringify({ application: 'Defterdar', mode: 'local' }));
      return;
    }
    if (pathname === '/api/historical-semesters' && ['GET', 'HEAD'].includes(req.method || '')) {
      const params = new URLSearchParams(rawQuery);
      const termCode = params.get('term');
      const archiveRoot = path.join(__dirname, '../local-imports/past-semesters');
      try {
        if (termCode) {
          if (!/^\d{6}$/.test(termCode)) {
            res.writeHead(400, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Invalid term code.' }));
            return;
          }
          const body = await readFile(path.join(archiveRoot, 'defterdar', `semester-${termCode}.json`));
          res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
          res.end(req.method === 'HEAD' ? undefined : body);
          return;
        }
        const indexRaw = JSON.parse(await readFile(path.join(archiveRoot, 'index.json'), 'utf8'));
        let benchmarkSummary = null;
        try {
          const benchRaw = JSON.parse(await readFile(path.join(archiveRoot, 'benchmark-report.json'), 'utf8'));
          const { semesters: _omit, ...rest } = benchRaw;
          benchmarkSummary = rest;
        } catch {}
        const payload = JSON.stringify({ ...indexRaw, benchmarkSummary });
        res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
        res.end(req.method === 'HEAD' ? undefined : payload);
        return;
      } catch {
        res.writeHead(404, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Historical semester archive not found.' }));
        return;
      }
    }
    if (pathname === '/api/planner') return planner(req, res);
    if (pathname === '/api/feedback') return feedback(req, res);
    const filename = pathname === '/' ? 'index.html' : pathname.slice(1);
    const type = assets[path.extname(filename)];
    if (!['GET', 'HEAD'].includes(req.method || '') || !/^(build\/)?[\w.-]+$/.test(filename) || !type) {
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
