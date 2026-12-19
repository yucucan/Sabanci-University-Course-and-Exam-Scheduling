// Improvements and bugs: the shared board through a stubbed /api/feedback, then browser-local storage.
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { boot } from '../test/boot.ts';

type Entry = { kind: string; summary: string; details: string };
const records: Entry[] = [];
const older: Entry[] = Array.from({ length: 51 }, (_, i) => ({ kind: 'bug', summary: 'Older bug ' + i, details: 'Earlier feedback' }));
let reject = false;
let offline = false;
const json = (body: unknown) => ({ ok: true, json: async () => body });

// Downloads: the file name a link asks for, and the Blob it links to.
const downloads: { filename: string; blob: Blob }[] = [];
const blobs = new Map<string, Blob>();
const read = (blob: Blob) => new Promise<Entry[]>((resolve, reject) => {
  const reader = new window.FileReader();
  reader.onload = () => resolve(JSON.parse(String(reader.result)));
  reader.onerror = reject;
  reader.readAsText(blob);
});

let app: Awaited<ReturnType<typeof boot>>;
beforeAll(async () => {
  vi.stubGlobal('fetch', async (url: string, options?: RequestInit) => {
    if (offline) return { ok: false, status: 404 };
    if (url === '/api/feedback?all=1') return json({ entries: [...records, ...older], complete: true });
    expect(url).toBe('/api/feedback');
    if (options?.method === 'POST') {
      if (reject) return { ok: false };
      records.unshift(JSON.parse(String(options.body)));
      return { ok: true };
    }
    return json({ entries: [...records] });
  });
  URL.createObjectURL = (blob: Blob) => {
    const url = 'blob:http://localhost/' + blobs.size;
    blobs.set(url, blob);
    return url;
  };
  URL.revokeObjectURL = () => {};
  vi.spyOn(window.HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (this.download && blobs.has(this.href)) downloads.push({ filename: this.download, blob: blobs.get(this.href)! });
  });
  app = await boot();
});
afterAll(() => vi.unstubAllGlobals());

const form = () => document.querySelector<HTMLFormElement>('#feedback-form')!;
const field = (name: string) => form().elements.namedItem(name) as HTMLInputElement;
function submit(summary: string, details: string) {
  fireEvent.input(field('summary'), { target: { value: summary } });
  fireEvent.input(field('details'), { target: { value: details } });
  fireEvent.click(form().querySelector('button[type="submit"]')!);
}
const ready = () => waitFor(() => expect(form().querySelector<HTMLButtonElement>('button[type="submit"]')!.disabled).toBe(false));
const note = () => document.querySelector('#feedback-details-note')!.textContent;

describe('the shared board', () => {
  test('opens on its page, with its sidebar link marked', async () => {
    app.route('feedback');
    await waitFor(() => expect(document.querySelector('#feedback-visibility')!.textContent).toMatch(/local installation/i));
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Improvements and bugs');
    expect(document.querySelector('#sidebar a[href="#feedback"].active')).not.toBeNull();
  });

  test('refuses an empty summary; a refused save keeps the text', async () => {
    await ready();
    submit('   ', 'Steps to reproduce');
    expect(records).toHaveLength(0);
    fireEvent.change(form().querySelector('select')!, { target: { value: 'bug' } });
    expect(note()).toMatch(/steps/);
    reject = true;
    submit('Room filter issue', 'Steps to reproduce');
    await waitFor(() => expect(document.querySelector('#feedback-status')!.textContent).toMatch(/still in/));
    expect(field('summary').value).toBe('Room filter issue');
    reject = false;
  });

  test('saves reports, shows markup as text, and lists them after a visit elsewhere', async () => {
    await ready();
    submit('Room filter issue', 'Steps to reproduce\n<img src=x onerror=alert(1)>');
    await waitFor(() => expect(records).toHaveLength(1));
    await waitFor(() => expect(note()).toMatch(/scheduling task/));
    await ready();
    submit('Show archived schedules', 'Compare against the prior semester.');
    await waitFor(() => expect(records).toHaveLength(2));
    app.route('dashboard');
    app.route('feedback');
    await waitFor(() => expect(document.querySelector('#feedback-improvements h3')?.textContent).toBe('Show archived schedules'));
    const bug = document.querySelector('#feedback-bugs li')!;
    expect(bug.querySelector('h3')!.textContent).toBe('Room filter issue');
    expect(bug.querySelector('img')).toBeNull();
    expect(bug.querySelector('p')!.textContent).toMatch(/\n<img src=x/);
  });

  test('what is typed stays through a render', () => {
    field('summary').value = 'Typed before a render';
    app.render();
    expect(field('summary').value).toBe('Typed before a render');
    field('summary').value = '';
  });

  test('downloads the whole archive, newest first', async () => {
    fireEvent.click(document.querySelector('#download-feedback')!);
    await waitFor(() => expect(downloads).toHaveLength(1));
    expect(downloads[0].filename).toBe('defterdar-feedback.json');
    const entries = await read(downloads[0].blob);
    expect(entries).toHaveLength(53);
    expect(entries.slice(0, 2).map((e) => e.kind)).toEqual(['improvement', 'bug']);
  });
});

test('with ?storage=local, reports stay in this browser and download from there', async () => {
  offline = true;
  history.replaceState(null, '', '/?storage=local#dashboard');
  app.route('dashboard');
  app.route('feedback');
  await waitFor(() => expect(document.querySelector('#feedback-visibility')!.textContent).toMatch(/saved in this browser/));
  submit('Offline suggestion', 'Make exam filters easier to find.');
  const { readLocalFeedback } = await import('../core/feedback.ts');
  await waitFor(() => expect(readLocalFeedback()).toHaveLength(1));
  fireEvent.click(document.querySelector('#download-feedback')!);
  await waitFor(() => expect(downloads).toHaveLength(2));
  expect((await read(downloads[1].blob))[0].summary).toBe('Offline suggestion');
  history.replaceState(null, '', '/');
});
