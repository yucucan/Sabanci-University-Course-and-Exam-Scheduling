import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import type { Database } from '../server/database';
import { createAppGate } from '../server/app-gate';
import { feedbackHandler } from '../server/feedback';

const assets: Record<string, string> = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.map': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
};
import { plannerHandler } from '../server/planner';

export interface SiteOptions {
  allowRemoteHost?: boolean;
  allowedHost?: string;
  appPassword?: string;
  appSecret?: string;
  cookieSecure?: boolean;
  requireAppPassword?: boolean;
}

const LOCAL_HOST_RE = /^(127\.0\.0\.1|localhost|\[::1\])(:[0-9]+)?$/i;

function isAllowedHost(hostHeader: string, options?: SiteOptions): boolean {
  if (!hostHeader || /[\s\u0000-\u001f\u007f]/.test(hostHeader)) return false;
  if (LOCAL_HOST_RE.test(hostHeader)) return true;
  if (options?.allowedHost) {
    const hostname = hostHeader.replace(/:\d+$/, '').toLowerCase();
    return hostname === options.allowedHost.toLowerCase() || hostHeader.toLowerCase() === options.allowedHost.toLowerCase();
  }
  return Boolean(options?.allowRemoteHost);
}

export function site(
  db: Database,
  secret: string,
  deliver?: (email: string, code: string) => void,
  operatorKey?: string,
  requireSignIn = false,
  options?: SiteOptions,
) {
  const planner = plannerHandler(
    () => db,
    deliver,
    operatorKey,
    requireSignIn,
    Boolean(options?.allowRemoteHost && options?.cookieSecure !== false),
  );
  const feedback = feedbackHandler(
    () => db,
    () => secret,
    Boolean(options?.allowRemoteHost),
  );
  const appGate = createAppGate({
    password: options?.appPassword,
    secret: options?.appSecret,
    cookieSecure: options?.cookieSecure,
    required: options?.requireAppPassword,
  });
  const answer = async (req: IncomingMessage, res: ServerResponse) => {
    const [pathname, rawQuery = ''] = (req.url || '/').split('?');
    if (pathname === '/health' && ['GET', 'HEAD'].includes(req.method || '')) {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : JSON.stringify({ status: 'ok' }));
      return;
    }
    if (!isAllowedHost(req.headers.host || '', options)) {
      res.writeHead(403).end();
      return;
    }
    if (pathname === '/api/health' && ['GET', 'HEAD'].includes(req.method || '')) {
      res.writeHead(200, { 'content-type': 'application/json', 'cache-control': 'no-store' });
      res.end(
        req.method === 'HEAD'
          ? undefined
          : JSON.stringify({ application: 'Defterdar', mode: options?.allowRemoteHost ? 'cloud' : 'local' }),
      );
      return;
    }
    if (await appGate(req, res, pathname, rawQuery)) return;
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
    if (!['GET', 'HEAD'].includes(req.method || '') || !/^(build\/(fonts\/)?)?[\w.-]+$/.test(filename) || !type) {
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
  };
  // An error in one request must not end the process, and with it everyone else's session.
  return createServer((req, res) => {
    answer(req, res).catch((error) => {
      console.error('Request failed:', error);
      if (res.headersSent) res.destroy();
      else res.writeHead(500, { 'content-type': 'application/json' }).end(JSON.stringify({ error: 'Something went wrong. Try again.' }));
    });
  });
}
