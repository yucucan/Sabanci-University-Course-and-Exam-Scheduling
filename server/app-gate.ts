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
  /** A proxy in front adds the visitor's address to X-Forwarded-For. Without one, anybody can write that header. */
  trustProxy?: boolean;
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

export function clientAddress(req: IncomingMessage, trustProxy = false): string {
  if (!trustProxy) return req.socket.remoteAddress || 'unknown';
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

// The sign-in page follows the theme chosen on the site. The site's files are behind the password, so the
// page carries the theme colours of site.css and index.html's script that applies the saved theme, and
// its picture and typeface have addresses of their own (signInFile).
const FRONTEND = path.join(__dirname, '../frontend');
function readTheme(): { css: string; script: string } {
  // With LF line ends, as the browser reads them: the policy's hashes must match on a Windows checkout too.
  const read = (file: string) => readFileSync(path.join(FRONTEND, file), 'utf8').replace(/\r\n/g, '\n');
  const css = (read('src/site/site.css').match(/^(?::root, )?\[data-theme="\w+"\] \{[^}]*\}/gm) || []).join('\n');
  const script = read('index.html').match(/<script>[^<]*defterdar-theme[^<]*<\/script>/)?.[0] || '';
  return { css, script };
}
let theme: ReturnType<typeof readTheme> | undefined;

// The sign-in page is in Turkish unless English was chosen, here or on the site. Both keep the choice as
// src/i18n.ts does: a cookie for this page, localStorage for the site.
const TURKISH: Record<string, string> = {
  'Sign in': 'Giriş yap', 'Courses and exams': 'Ders ve sınav programı', Password: 'Şifre', Language: 'Dil',
  Show: 'Göster', Hide: 'Gizle', 'Show the password': 'Şifreyi göster', 'Hide the password': 'Şifreyi gizle',
  'No password has been set for this site yet.': 'Bu site için henüz bir şifre belirlenmedi.',
  'Too many attempts. Try again in a few minutes.': 'Çok fazla deneme yapıldı. Birkaç dakika sonra yeniden deneyin.',
  'That did not work. Try again.': 'İşlem tamamlanamadı. Yeniden deneyin.',
  'That password is not right.': 'Şifre doğru değil.',
};
const inEnglish = (req: IncomingMessage) => readCookie(req, 'defterdar-lang') === 'en';

const SIGN_IN_FILES: Record<string, [file: string, type: string]> = {
  '/login/cover.webp': [path.join(__dirname, 'sign-in-cover.webp'), 'image/webp'],
  '/login/mona-sans.woff2': [path.join(FRONTEND, 'build/fonts/mona-sans-latin-wght-normal.woff2'), 'font/woff2'],
};
function signInFile(pathname: string): { body: Buffer; type: string } | null {
  if (!Object.hasOwn(SIGN_IN_FILES, pathname)) return null;
  const [file, type] = SIGN_IN_FILES[pathname];
  try {
    return { body: readFileSync(file), type };
  } catch {
    return null;
  }
}

function loginHtml(nextPath: string, errorMessage: string | null, unconfigured = false, english = false): string {
  const t = (text: string) => (english ? text : TURKISH[text] ?? text);
  const action = nextPath && nextPath !== '/' ? `/login?next=${encodeURIComponent(nextPath)}` : '/login';
  theme ??= readTheme();
  const message = unconfigured ? 'No password has been set for this site yet.' : errorMessage;
  return `<!doctype html>
<html lang="${english ? 'en' : 'tr'}" data-theme="light">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${t('Sign in')} – Defterdar</title>
  ${theme.script}
  <style>
    @font-face { font-family: 'Mona Sans Variable'; src: url(/login/mona-sans.woff2) format('woff2'); font-weight: 200 900; font-display: swap; }
    ${theme.css}
    * { box-sizing: border-box; }
    body { margin: 0; min-height: 100vh; display: grid; grid-template-columns: 520px minmax(0, 1fr); background: var(--paper); color: var(--ink); font: 400 16px/1.45 'Mona Sans Variable', system-ui, sans-serif; }
    .art { position: relative; background: var(--green) url(/login/cover.webp) center / cover; }
    .plate { position: absolute; left: 50%; top: 36%; transform: translate(-50%, -50%); width: 300px; max-width: 82%; min-height: 176px; background: #fff; color: #1c2624; border-radius: 3px; display: flex; flex-direction: column; align-items: center; justify-content: center; box-shadow: 0 0 0 7px #fff, 0 0 0 8.5px #14513f; }
    .plate b { font-weight: 800; font-size: 38px; letter-spacing: -.025em; line-height: 1.1; }
    .plate span { color: #5c6965; margin-top: 6px; }
    main { align-self: center; padding: 40px clamp(28px, 8vw, 110px); }
    h1 { margin: 0 0 28px; font-size: 40px; font-weight: 720; line-height: 1.15; letter-spacing: -.012em; }
    label { display: block; font-size: 14px; font-weight: 600; margin-bottom: 6px; }
    .field { position: relative; max-width: 400px; margin-bottom: 24px; }
    input { width: 100%; min-height: 46px; padding: 0 76px 0 14px; background: var(--paper); color: var(--ink); border: 1px solid var(--edge); border-radius: 8px; font: inherit; font-size: 17px; }
    button { min-height: 47px; padding: 0 24px; border: 0; border-radius: 8px; background: var(--green); color: var(--on-green); font: inherit; font-weight: 650; cursor: pointer; }
    button:hover { filter: brightness(1.12); }
    .show { position: absolute; right: 4px; top: 4px; min-height: 38px; padding: 0 12px; background: none; color: var(--link); font-size: 15px; }
    .lang { position: absolute; right: 48px; top: 36px; display: flex; padding: 3px; border-radius: 9px; background: var(--mist); }
    .lang button { min-height: 32px; padding: 0 15px; border-radius: 6px; background: none; color: var(--ink); font-size: 14px; font-weight: 500; }
    .lang button[aria-pressed=true] { background: var(--ink); color: var(--paper); font-weight: 650; }
    :focus-visible { outline: 3px solid var(--saf); outline-offset: 2px; }
    .error { max-width: 400px; background: var(--red-bg); color: var(--red); font-weight: 600; border-radius: 8px; padding: 11px 14px; margin-bottom: 20px; }
    @media (max-width: 1080px) { body { grid-template-columns: minmax(0, 1fr); grid-template-rows: 240px 1fr; } .plate { top: 50%; min-height: 130px; } main { align-self: start; padding-top: 88px; } .lang { right: 24px; top: 264px; } }
  </style>
</head>
<body>
  <div class="art"><div class="plate"><b>Defterdar</b><span>${t('Courses and exams')}</span></div></div>
  <div class="lang" role="group" aria-label="${t('Language')}"><button type="button" lang="tr" aria-pressed="${!english}">Türkçe</button><button type="button" lang="en" aria-pressed="${english}">English</button></div>
  <script>
    document.querySelectorAll('.lang button').forEach(function (button) {
      button.onclick = function () {
        try { localStorage.setItem('defterdar-lang', button.lang); } catch (_) {}
        document.cookie = 'defterdar-lang=' + button.lang + '; path=/; max-age=31536000; samesite=lax';
        location.replace(location.href);
      };
    });
  </script>
  <main>
    <h1>${english ? 'Sign in' : 'Giriş'}</h1>
    ${message ? `<div class="error" role="alert">${esc(t(message))}</div>` : ''}
    ${unconfigured ? '' : `<form method="post" action="${esc(action)}">
      <label for="password">${t('Password')}</label>
      <div class="field"><input id="password" name="password" type="password" autocomplete="current-password" required autofocus><button type="button" class="show" data-hide="${t('Hide')}|${t('Hide the password')}" data-show="${t('Show')}|${t('Show the password')}" aria-label="${t('Show the password')}" hidden>${t('Show')}</button></div>
      <button type="submit">${t('Sign in')}</button>
    </form>
    <script>
      (function () {
        var input = document.getElementById('password'), show = document.querySelector('.show');
        show.hidden = false;
        show.onclick = function () {
          var hidden = input.type === 'password';
          input.type = hidden ? 'text' : 'password';
          var text = (hidden ? show.dataset.hide : show.dataset.show).split('|');
          show.textContent = text[0];
          show.setAttribute('aria-label', text[1]);
          input.focus();
        };
        input.form.onsubmit = function () { input.type = 'password'; };
      })();
    </script>`}
  </main>
</body>
</html>`;
}

// The sign-in page runs its own style and script and nothing else.
const ownCode = (tag: string) =>
  loginHtml('/', null).split(`<${tag}>`).slice(1)
    .map((part) => `'sha256-${createHash('sha256').update(part.split(`</${tag}>`)[0]).digest('base64')}'`).join(' ');
const SIGN_IN_POLICY =
  `default-src 'none'; style-src ${ownCode('style')}; script-src ${ownCode('script')}; font-src 'self'; img-src 'self'; ` +
  "form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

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
      'content-security-policy': SIGN_IN_POLICY,
      'x-content-type-options': 'nosniff',
      'referrer-policy': 'same-origin',
      'cache-control': 'no-store',
      ...extra,
    };
  }

  function sendSignInFile(res: ServerResponse, method: string, pathname: string): boolean {
    const file = method === 'GET' || method === 'HEAD' ? signInFile(pathname) : null;
    if (!file) return false;
    res.writeHead(200, gateHeaders({ 'content-type': file.type, 'cache-control': 'public, max-age=86400' }));
    res.end(method === 'HEAD' ? undefined : file.body);
    return true;
  }

  if (required && !password) {
    return async (req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> => {
      const method = req.method || 'GET';
      if ((method === 'GET' || method === 'HEAD') && (pathname === '/health' || pathname === '/api/health')) {
        return false;
      }
      if (sendSignInFile(res, method, pathname)) return true;
      if (pathname === '/login') {
        res.writeHead(503, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
        res.end(method === 'HEAD' ? undefined : loginHtml('/', null, true, inEnglish(req)));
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

    if (sendSignInFile(res, method, pathname)) return true;
    // Another site could otherwise use up the guesses of its visitors, or sign them out.
    if (method === 'POST' && (pathname === '/login' || pathname === '/logout') && req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(403, gateHeaders()).end();
      return true;
    }
    if (pathname === '/login') {
      const params = new URLSearchParams(rawQuery);
      const nextPath = safeNextPath(params.get('next'));
      if (method === 'GET' || method === 'HEAD') {
        if (isAuthenticated(req)) {
          res.writeHead(302, gateHeaders({ location: nextPath })).end();
          return true;
        }
        const html = loginHtml(nextPath, null, false, inEnglish(req));
        res.writeHead(200, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
        res.end(method === 'HEAD' ? undefined : html);
        return true;
      }
      if (method === 'POST') {
        const ip = clientAddress(req, options.trustProxy);
        const tooMany = () => {
          res.writeHead(429, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
          res.end(loginHtml(nextPath, 'Too many attempts. Try again in a few minutes.', false, inEnglish(req)));
          return true;
        };
        if (isThrottled(ip)) return tooMany();
        let submitted = '';
        try {
          const form = await readFormBody(req);
          submitted = form.get('password') || '';
        } catch {
          res.writeHead(400, gateHeaders({ 'content-type': 'text/html; charset=utf-8' }));
          res.end(loginHtml(nextPath, 'That did not work. Try again.', false, inEnglish(req)));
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
        res.end(loginHtml(nextPath, 'That password is not right.', false, inEnglish(req)));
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
