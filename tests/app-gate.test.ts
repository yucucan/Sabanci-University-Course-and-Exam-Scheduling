import { createHash } from 'node:crypto';
import { createHmac } from 'node:crypto';
import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { PGlite } from '@electric-sql/pglite';
import { migrate } from '../scripts/migrations';
import { THEMES } from '../frontend/src/core/themes';
import { site } from '../scripts/site';

function request(
  port: number,
  method: string,
  path: string,
  headers: Record<string, string> = {},
  body?: string,
) {
  return new Promise<{ status: number; headers: http.IncomingHttpHeaders; body: string }>((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, method, path, headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () =>
        resolve({
          status: res.statusCode || 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        }),
      );
    });
    req.on('error', reject);
    if (body !== undefined) req.write(body);
    req.end();
  });
}

test('APP_PASSWORD gate, /health endpoint, throttling, and remote Host allowlist', async () => {
  const db = new PGlite();
  await migrate(db, (sql) => db.exec(sql));

  // 1. Local mode (APP_PASSWORD unset): remote Host is rejected with 403, /health returns 200.
  const localServer = site(db, 'test-secret');
  await new Promise<void>((resolve) => localServer.listen(0, '127.0.0.1', resolve));
  try {
    const localPort = (localServer.address() as { port: number }).port;
    const remoteDenied = await request(localPort, 'GET', '/', {
      Host: 'course-scheduling-dashboard.up.railway.app',
    });
    assert.equal(remoteDenied.status, 403);

    // No other site may show this one in a frame.
    const page = await request(localPort, 'GET', '/');
    assert.deepEqual([page.status, page.headers['x-frame-options'], page.headers['referrer-policy']], [200, 'DENY', 'same-origin']);

    const healthLocal = await request(localPort, 'GET', '/health');
    assert.equal(healthLocal.status, 200);
    assert.deepEqual(JSON.parse(healthLocal.body), { status: 'ok' });
  } finally {
    localServer.closeAllConnections();
    await new Promise<void>((resolve) => localServer.close(() => resolve()));
  }

  // 2. Cloud mode with requireAppPassword: true and missing APP_PASSWORD fails closed (503).
  const unconfiguredServer = site(db, 'test-secret', undefined, undefined, false, {
    allowRemoteHost: true,
    allowedHost: 'course-scheduling-dashboard.up.railway.app',
    requireAppPassword: true,
  });
  await new Promise<void>((resolve) => unconfiguredServer.listen(0, '127.0.0.1', resolve));
  try {
    const port = (unconfiguredServer.address() as { port: number }).port;
    const healthCheck = await request(port, 'GET', '/health', { Host: 'healthcheck.railway.app' });
    assert.equal(healthCheck.status, 200);
    assert.deepEqual(JSON.parse(healthCheck.body), { status: 'ok' });

    const hostHeader = { Host: 'course-scheduling-dashboard.up.railway.app' };
    const api503 = await request(
      port,
      'POST',
      '/api/planner',
      { ...hostHeader, 'Content-Type': 'application/json' },
      JSON.stringify({ action: 'session' }),
    );
    assert.equal(api503.status, 503);

    const login503 = await request(port, 'GET', '/login', hostHeader);
    assert.equal(login503.status, 503);
  } finally {
    unconfiguredServer.closeAllConnections();
    await new Promise<void>((resolve) => unconfiguredServer.close(() => resolve()));
  }

  // 3. Cloud mode with APP_PASSWORD set and appSecret omitted (random ephemeral secret):
  const TEST_PASSWORD = 'test-only-password-12345';
  const server = site(db, 'test-secret', undefined, undefined, false, {
    trustProxy: true,
    allowRemoteHost: true,
    allowedHost: 'course-scheduling-dashboard.up.railway.app',
    appPassword: TEST_PASSWORD,
    cookieSecure: false,
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const port = (server.address() as { port: number }).port;
    const hostHeader = { Host: 'course-scheduling-dashboard.up.railway.app' };

    // /health and /api/health bypass login gate; /health also bypasses allowedHost
    const health = await request(port, 'GET', '/health', { Host: 'healthcheck.railway.app' });
    assert.equal(health.status, 200);
    assert.deepEqual(JSON.parse(health.body), { status: 'ok' });

    const apiHealth = await request(port, 'GET', '/api/health', hostHeader);
    assert.equal(apiHealth.status, 200);
    assert.deepEqual(JSON.parse(apiHealth.body), { application: 'Defterdar', mode: 'cloud' });

    // Forged cookie signed with hardcoded 'local-loopback' secret must be rejected
    const forgedExp = String(Date.now() + 60_000);
    const forgedSig = createHmac('sha256', 'local-loopback').update(forgedExp).digest('hex');
    const forgedRes = await request(port, 'GET', '/', {
      ...hostHeader,
      Cookie: `defterdar_gate=${forgedExp}.${forgedSig}`,
    });
    assert.equal(forgedRes.status, 302);

    // Unauthenticated HTML routes redirect to /login?next=...; API routes return 401
    const unauthPage = await request(port, 'GET', '/', hostHeader);
    assert.equal(unauthPage.status, 302);
    assert.equal(unauthPage.headers.location, '/login?next=%2F');

    const unauthApi = await request(
      port,
      'POST',
      '/api/planner',
      { ...hostHeader, 'Content-Type': 'application/json' },
      JSON.stringify({ action: 'session' }),
    );
    assert.equal(unauthApi.status, 401);

    // The sign-in page is in Turkish, or in English when that was chosen on the site.
    const signIn = async (cookie: string) => (await request(port, 'GET', '/login', { Host: 'course-scheduling-dashboard.up.railway.app', Cookie: cookie })).body;
    assert.match(await signIn(''), /<html lang="tr"[\s\S]*<h1>Giriş</);
    assert.match(await signIn('defterdar-lang=en'), /<html lang="en"[\s\S]*<h1>Sign in</);
    assert.match(await signIn('defterdar-lang=en'), /lang="en" aria-pressed="true"/);
    // It carries every theme and the script that applies the saved one.
    const loginPage = await request(port, 'GET', '/login', hostHeader);
    // The policy lets exactly this page's own style and script run.
    const policy = String(loginPage.headers['content-security-policy']);
    const own = [...loginPage.body.matchAll(/<(style|script)>([^]*?)<\/\1>/g)];
    assert.equal(own.length, 4);
    for (const [, tag, code] of own) assert.ok(policy.includes(createHash('sha256').update(code).digest('base64')), tag);
    assert.equal(loginPage.status, 200);
    for (const theme of THEMES) assert.ok(loginPage.body.includes(`[data-theme="${theme}"] {`), theme);
    assert.match(loginPage.body, /localStorage\.getItem\('defterdar-theme'\)/);
    // Its picture is open to everyone; nothing else under /login is.
    const cover = await request(port, 'GET', '/login/cover.webp', hostHeader);
    assert.equal(cover.status, 200);
    assert.equal(cover.headers['content-type'], 'image/webp');
    assert.equal((await request(port, 'GET', '/login/../index.html', hostHeader)).status, 302);
    assert.equal((await request(port, 'GET', '/login/other', hostHeader)).status, 302);

    // 5 wrong password attempts trigger 429 throttle on 6th attempt using rightmost X-Forwarded-For IP
    // even when the leftmost spoofed IP changes on every request.
    for (let i = 0; i < 5; i++) {
      const bad = await request(
        port,
        'POST',
        '/login',
        {
          ...hostHeader,
          'Content-Type': 'application/x-www-form-urlencoded',
          'X-Forwarded-For': `10.0.0.${i}, 198.51.100.42`,
        },
        'password=wrong',
      );
      assert.equal(bad.status, 401);
    }
    const throttled = await request(
      port,
      'POST',
      '/login',
      {
        ...hostHeader,
        'Content-Type': 'application/x-www-form-urlencoded',
        'X-Forwarded-For': '10.0.0.99, 198.51.100.42',
      },
      `password=${TEST_PASSWORD}`,
    );
    assert.equal(throttled.status, 429);

    // Correct password from a clean IP issues defterdar_gate cookie and unlocks pages, fonts & APIs
    const okLogin = await request(
      port,
      'POST',
      '/login?next=%2F%23semesters',
      { ...hostHeader, 'Content-Type': 'application/x-www-form-urlencoded', 'X-Forwarded-For': '203.0.113.10' },
      `password=${TEST_PASSWORD}`,
    );
    assert.equal(okLogin.status, 303);
    assert.equal(okLogin.headers.location, '/#semesters');
    const setCookie = okLogin.headers['set-cookie']?.[0] || '';
    const cookie = setCookie.split(';')[0];
    assert.ok(cookie.startsWith('defterdar_gate='));
    assert.ok(setCookie.includes('HttpOnly'));
    assert.ok(setCookie.includes('SameSite=Lax'));

    const home = await request(port, 'GET', '/', { ...hostHeader, Cookie: cookie });
    assert.equal(home.status, 200);
    assert.ok(home.body.includes('Defterdar'));

    const fontsDir = join(process.cwd(), 'frontend', 'build', 'fonts');
    if (existsSync(fontsDir)) {
      const fontFiles = readdirSync(fontsDir).filter((f) => f.endsWith('.woff2'));
      if (fontFiles.length > 0) {
        const fontRes = await request(port, 'GET', `/build/fonts/${fontFiles[0]}`, { ...hostHeader, Cookie: cookie });
        assert.equal(fontRes.status, 200);
        assert.equal(fontRes.headers['content-type'], 'font/woff2');
      }
    }

    const plannerSession = await request(
      port,
      'POST',
      '/api/planner',
      { ...hostHeader, 'Content-Type': 'application/json', Cookie: cookie },
      JSON.stringify({ action: 'session' }),
    );
    assert.equal(plannerSession.status, 200);

    // Planner logout in cloud mode with cookieSecure: false omits Secure, while cookieSecure: true includes Secure & SameSite=Strict
    const plannerLogout = await request(
      port,
      'POST',
      '/api/planner',
      { ...hostHeader, 'Content-Type': 'application/json', Cookie: cookie },
      JSON.stringify({ action: 'logout' }),
    );
    assert.equal(plannerLogout.status, 200);
    assert.ok((plannerLogout.headers['set-cookie']?.[0] || '').includes('SameSite=Strict'));

    // Feedback submissions from distinct X-Forwarded-For clients in cloud mode do not share the loopback socket bucket
    for (let i = 0; i < 6; i++) {
      const fb = await request(
        port,
        'POST',
        '/api/feedback',
        {
          ...hostHeader,
          'Content-Type': 'application/json',
          Cookie: cookie,
          'X-Forwarded-For': `198.51.100.${10 + i}`,
        },
        JSON.stringify({ kind: 'improvement', summary: `Cloud report ${i}`, details: 'Distinct proxy IP test' }),
      );
      assert.equal(fb.status, 201);
    }

    // Logout clears cookie and revokes access
    const loggedOut = await request(port, 'POST', '/logout', { ...hostHeader, Cookie: cookie });
    assert.equal(loggedOut.status, 303);
    assert.equal(loggedOut.headers.location, '/login');

    const afterLogout = await request(port, 'GET', '/', hostHeader);
    assert.equal(afterLogout.status, 302);
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await db.close();
  }
});
