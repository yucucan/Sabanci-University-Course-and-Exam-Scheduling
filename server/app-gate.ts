import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

const COOKIE_NAME = 'defterdar_gate';
const SESSION_TTL_SECONDS = 12 * 60 * 60;
const MAX_ATTEMPTS = 5;
const WINDOW_MS = 5 * 60 * 1000;
const MAX_FORM_BYTES = 8 * 1024;

export interface AppGateOptions {
  password?: string;
  secret?: string;
  cookieSecure?: boolean;
  required?: boolean;
}

const esc = (value: string) =>
  value.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] || c));

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

function safeNextPath(raw: string | null): string {
  // Resolved the way a browser does it, so that tabs, backslashes or dots cannot turn the path into
  // another site; the result is also percent-encoded, which a Location header needs.
  if (!raw || !raw.startsWith('/')) return '/';
  try {
    const url = new URL(raw, 'http://here.invalid');
    const next = url.pathname + url.search + url.hash;
    return url.origin === 'http://here.invalid' && !next.startsWith('//') ? next : '/';
  } catch {
    return '/';
  }
}

function clientIp(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  const raw = Array.isArray(forwarded) ? forwarded[forwarded.length - 1] : forwarded;
  const parts = raw ? raw.split(',').map((s) => s.trim()).filter(Boolean) : [];
  return parts[parts.length - 1] || req.socket.remoteAddress || 'unknown';
}

function readCookie(req: IncomingMessage, name: string): string {
  const header = req.headers.cookie || '';
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() === name) return part.slice(idx + 1).trim();
  }
  return '';
}

async function readFormBody(req: IncomingMessage): Promise<URLSearchParams> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_FORM_BYTES) throw new Error('Form submission too large.');
    chunks.push(chunk);
  }
  return new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
}

// The sign-in page follows the theme chosen on the site. Its files are behind the password, so the page
// carries the theme colours of palette.css and index.html's script that applies the saved theme.
function readTheme(): { css: string; script: string } {
  const read = (file: string) => readFileSync(path.join(__dirname, '../frontend', file), 'utf8');
  const css = (read('palette.css').match(/(?::root,\s*)?\[data-theme="[\w-]+"\] \{[^}]*\}/g) || []).join('\n');
  const script = read('index.html').match(/<script>[^<]*defterdar-theme[^<]*<\/script>/)?.[0] || '';
  return { css, script };
}
let theme: ReturnType<typeof readTheme> | undefined;

function loginHtml(nextPath: string, errorMessage: string | null, unconfigured = false): string {
  const action = nextPath && nextPath !== '/' ? `/login?next=${encodeURIComponent(nextPath)}` : '/login';
  theme ??= readTheme();
  return `<!doctype html>
<html lang="en" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>Defterdar · Sign in / Giriş</title>
  ${theme.script}
  <style>
    ${theme.css}
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: var(--surface); color: var(--ink); font-family: system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif; }
    .card { width: min(380px, 92vw); box-sizing: border-box; background: var(--card); border: 1px solid var(--border); border-radius: 12px; padding: 28px; box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08); }
    h1 { margin: 0 0 6px; font-size: 20px; }
    p { margin: 0 0 18px; color: var(--muted); font-size: 14px; }
    label { display: block; font-size: 13px; font-weight: 600; margin-bottom: 6px; }
    input[type="password"] { width: 100%; box-sizing: border-box; padding: 10px 12px; background: var(--card); color: var(--ink); border: 1px solid var(--border-strong); border-radius: 8px; font-size: 15px; margin-bottom: 14px; }
    button { width: 100%; padding: 10px 14px; border: 0; border-radius: 8px; background: var(--blue); color: var(--on-accent); font-size: 15px; font-weight: 600; cursor: pointer; }
    button:hover { background: var(--blue-hover); }
    :focus-visible { outline: 2px solid var(--blue); outline-offset: 2px; }
    .error { background: var(--pink-tint); color: var(--pink); border: 1px solid var(--pink); border-radius: 8px; padding: 9px 12px; font-size: 13px; margin-bottom: 14px; }
  </style>
</head>
<body>
  <main class="card">
    <h1>Defterdar</h1>
    <p>Sabancı University Course &amp; Exam Scheduling / Sabancı Üniversitesi Ders ve Sınav Programı</p>
    ${unconfigured ? '<div class="error" role="alert">Access password is not configured. / Erişim şifresi yapılandırılmamış.</div>' : errorMessage ? `<div class="error" role="alert">${esc(errorMessage)}</div>` : ''}
    ${unconfigured ? '' : `<form method="post" action="${esc(action)}">
      <label for="password">Access password / Erişim şifresi</label>
      <input id="password" name="password" type="password" autocomplete="current-password" required autofocus>
      <button type="submit">Sign in / Giriş yap</button>
    </form>`}
  </main>
</body>
</html>`;
}

export function createAppGate(options: AppGateOptions = {}) {
  const password = options.password || '';
  const required = Boolean(options.required);
  if (!password && !required) {
    return async () => false;
  }

  const secret = options.secret || randomBytes(32).toString('hex');
  const cookieSecure = options.cookieSecure !== false;
  const failures = new Map<string, number[]>();

  function gateHeaders(extra: Record<string, string> = {}): Record<string, string> {
    return {
      'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'cache-control': 'no-store',
      ...extra,
    };
  }

  if (required && !password) {
    return async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> => {
      const method = req.method || 'GET';
      if ((method === 'GET' || method === 'HEAD') && (pathname === '/health' || pathname === '/api/health')) {
        return false;
      }
      if (pathname === '/login') {
        res.writeHead(503, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
        res.end(method === 'HEAD' ? undefined : loginHtml('/', null, true));
        return true;
      }
      if (pathname.startsWith('/api/')) {
        res
          .writeHead(503, gateHeaders({ 'content-type': 'application/json' }))
          .end(JSON.stringify({ error: 'Access password is not configured.' }));
        return true;
      }
      res.writeHead(302, gateHeaders({ location: '/login' })).end();
      return true;
    };
  }

  const passwordDigest = sha256(password);
  // Tied to the password: changing it ends every earlier session, also with a fixed SECRET_KEY.
  const tokenKey = createHmac('sha256', secret).update(passwordDigest).digest();

  function signToken(expMs: number): string {
    const payload = String(expMs);
    const sig = createHmac('sha256', tokenKey).update(payload).digest('hex');
    return `${payload}.${sig}`;
  }

  function isAuthenticated(req: IncomingMessage): boolean {
    const raw = readCookie(req, COOKIE_NAME);
    const dot = raw.indexOf('.');
    if (dot <= 0) return false;
    const payload = raw.slice(0, dot);
    const sig = raw.slice(dot + 1);
    const expMs = Number(payload);
    if (!Number.isFinite(expMs) || expMs <= Date.now()) return false;
    const expected = createHmac('sha256', tokenKey).update(payload).digest('hex');
    const sigBuf = Buffer.from(sig, 'utf8');
    const expBuf = Buffer.from(expected, 'utf8');
    return sigBuf.length === expBuf.length && timingSafeEqual(sigBuf, expBuf);
  }

  function pruneExpiredFailures(cutoff: number) {
    if (failures.size <= 1000) return;
    for (const [key, timestamps] of failures) {
      const kept = timestamps.filter((ts) => ts > cutoff);
      if (kept.length) failures.set(key, kept);
      else failures.delete(key);
    }
  }

  function isThrottled(ip: string): boolean {
    const cutoff = Date.now() - WINDOW_MS;
    pruneExpiredFailures(cutoff);
    const recent = (failures.get(ip) || []).filter((ts) => ts > cutoff);
    if (recent.length) failures.set(ip, recent);
    else failures.delete(ip);
    return recent.length >= MAX_ATTEMPTS;
  }

  function recordFailure(ip: string) {
    const now = Date.now();
    const cutoff = now - WINDOW_MS;
    pruneExpiredFailures(cutoff);
    const recent = (failures.get(ip) || []).filter((ts) => ts > cutoff);
    recent.push(now);
    failures.set(ip, recent);
  }

  function cookieAttributes(maxAgeSeconds: number): string {
    return `Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${cookieSecure ? '; Secure' : ''}`;
  }

  return async (
    req: IncomingMessage,
    res: ServerResponse,
    pathname: string,
    rawQuery: string,
  ): Promise<boolean> => {
    const method = req.method || 'GET';
    if ((method === 'GET' || method === 'HEAD') && (pathname === '/health' || pathname === '/api/health')) {
      return false;
    }

    if (pathname === '/login') {
      const params = new URLSearchParams(rawQuery);
      const nextPath = safeNextPath(params.get('next'));
      if (method === 'GET' || method === 'HEAD') {
        if (isAuthenticated(req)) {
          res.writeHead(302, gateHeaders({ location: nextPath })).end();
          return true;
        }
        const html = loginHtml(nextPath, null);
        res.writeHead(200, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
        res.end(method === 'HEAD' ? undefined : html);
        return true;
      }
      if (method === 'POST') {
        const ip = clientIp(req);
        const tooMany = () => {
          res.writeHead(429, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
          res.end(loginHtml(nextPath, 'Too many attempts. Try again in a few minutes. / Çok fazla deneme. Birkaç dakika sonra tekrar deneyin.'));
          return true;
        };
        if (isThrottled(ip)) return tooMany();
        let submitted = '';
        try {
          const form = await readFormBody(req);
          submitted = form.get('password') || '';
        } catch {
          res.writeHead(400, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
          res.end(loginHtml(nextPath, 'Invalid login submission. / Geçersiz giriş isteği.'));
          return true;
        }
        // Again: other attempts may have failed while this body was arriving.
        if (isThrottled(ip)) return tooMany();
        if (timingSafeEqual(sha256(submitted), passwordDigest)) {
          failures.delete(ip);
          const token = signToken(Date.now() + SESSION_TTL_SECONDS * 1000);
          res
            .writeHead(
              303,
              gateHeaders({
                location: nextPath,
                'set-cookie': `${COOKIE_NAME}=${token}; ${cookieAttributes(SESSION_TTL_SECONDS)}`,
              }),
            )
            .end();
          return true;
        }
        recordFailure(ip);
        res.writeHead(401, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
        res.end(loginHtml(nextPath, 'Incorrect password. / Hatalı şifre.'));
        return true;
      }
      res.writeHead(405, gateHeaders({ allow: 'GET, HEAD, POST' })).end();
      return true;
    }

    if (pathname === '/logout' && method === 'POST') {
      res
        .writeHead(
          303,
          gateHeaders({
            location: '/login',
            'set-cookie': `${COOKIE_NAME}=; ${cookieAttributes(0)}`,
          }),
        )
        .end();
      return true;
    }

    if (isAuthenticated(req)) {
      return false;
    }

    if (pathname.startsWith('/api/')) {
      res
        .writeHead(401, gateHeaders({ 'content-type': 'application/json' }))
        .end(JSON.stringify({ error: 'Authentication required.' }));
      return true;
    }

    const fullPath = rawQuery ? `${pathname}?${rawQuery}` : pathname;
    res.writeHead(302, gateHeaders({ location: `/login?next=${encodeURIComponent(fullPath)}` })).end();
    return true;
  };
}
