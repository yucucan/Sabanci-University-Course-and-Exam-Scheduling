import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright-core';
import { PGlite } from '@electric-sql/pglite';
import { site } from '../../scripts/site';
import { migrate } from '../../scripts/migrations';
import { workLoop } from '../../scripts/worker';

// A site of its own for a browser test: a database in memory, the server, the worker that starts the
// Python solver, and Chrome.

export interface TestSite {
  url: string;
  db: PGlite;
  browser: Browser;
  context: BrowserContext;
  page: Page;
  /** Where downloads are kept until the test ends. */
  files: string;
  /** Errors that no code caught, of every page of the test. */
  errors: string[];
  /** Runs stay queued while the worker rests. */
  startWorker(): void;
  stopWorker(): Promise<void>;
  /** Saves what `start` downloads. */
  download(start: () => Promise<unknown>, count?: number): Promise<string[]>;
}

export async function withSite(work: (site: TestSite) => Promise<void>, options: { worker?: boolean; theme?: string; password?: string } = {}): Promise<void> {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const files = await mkdtemp(path.join(tmpdir(), 'defterdar-'));
  const db = new PGlite();
  const server = site(db, 'test', undefined, undefined, false, options.password ? { appPassword: options.password, cookieSecure: false } : undefined);
  let worker: Promise<void> | undefined, stop = new AbortController();
  const errors: string[] = [];
  try {
    await migrate(db, (sql) => db.exec(sql));
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, acceptDownloads: true, reducedMotion: 'reduce' });
    context.setDefaultTimeout(20_000);
    // tsx names functions with a helper that code sent into the page does not have.
    await context.addInitScript('globalThis.__name = (f) => f');
    // The site opens in Turkish; the tests read the English.
    await context.addInitScript((theme) => {
      if (location.protocol !== 'http:') return; // the blank page before the site
      if (!localStorage.getItem('defterdar-lang')) localStorage.setItem('defterdar-lang', 'en');
      if (theme && !localStorage.getItem('defterdar-theme')) localStorage.setItem('defterdar-theme', theme);
    }, options.theme || '');
    context.on('page', (p) => p.on('pageerror', (e) => errors.push(e.message)));
    const page = await context.newPage();
    const own: TestSite = {
      url: 'http://127.0.0.1:' + (server.address() as { port: number }).port,
      db, browser, context, page, files, errors,
      startWorker() {
        if (worker) return;
        stop = new AbortController();
        worker = workLoop(db, stop.signal);
      },
      async stopWorker() {
        stop.abort();
        await worker;
        worker = undefined;
      },
      async download(start, count = 1) {
        const got = Promise.all(Array.from({ length: count }, (_, i) => page.waitForEvent('download', { predicate: ((n) => () => n++ === i)(0), timeout: 60_000 })));
        await start();
        return Promise.all((await got).map(async (d) => {
          const file = path.join(files, d.suggestedFilename());
          await d.saveAs(file);
          return file;
        }));
      },
    };
    if (options.worker !== false) own.startWorker();
    await work(own);
  } catch (error) {
    const shown = await browser.contexts()[0]?.pages()[0]?.locator('body').innerText().catch(() => '');
    console.error('The page showed:\n' + shown?.slice(0, 800));
    throw error;
  } finally {
    stop.abort();
    await browser.close();
    await worker;
    server.closeAllConnections();
    server.close();
    await db.close();
    await rm(files, { recursive: true, force: true });
  }
}

/** The Python of the project, which has openpyxl. */
export function pythonOf(): string {
  const own = path.resolve('.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
  return process.env.PYTHON_BIN || (existsSync(own) ? own : process.platform === 'win32' ? 'python' : 'python3');
}

/** An invented term of the size of Fall 2026: over 1,000 weekly meetings and 320 exams (verification/scale.py). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function fallTerm(): any {
  const made = spawnSync(pythonOf(), ['verification/scale.py'], { encoding: 'utf8', maxBuffer: 50_000_000, env: { ...process.env, PYTHONUTF8: '1' } });
  if (made.status !== 0) throw Error(made.stderr || String(made.error));
  return JSON.parse(made.stdout);
}

/** Puts a semester in the database through the site's own API and opens the site on it. */
export async function openTerm({ page, url }: TestSite, name: string, state: unknown): Promise<string> {
  await page.goto(url);
  await page.locator('#main h1').first().waitFor();
  const id = await page.evaluate(async ([name, state]) => {
    const res = await fetch('/api/planner', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', name, state, operation: crypto.randomUUID() }) });
    const value = await res.json();
    if (!res.ok) throw Error(value.error);
    return value.term as string;
  }, [name, state] as const);
  await page.reload();
  await page.locator('.r1 button.sem', { hasText: name }).waitFor();
  return id;
}
