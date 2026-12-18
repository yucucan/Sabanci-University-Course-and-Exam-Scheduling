import { downloadJson } from '../core/app.ts';
import { clearFeedbackDraft, feedbackArchive, feedbackIsLocal, feedbackKey, publishReport, readFeedbackDraft, readFeedbackFile, readLocalFeedback, saveFeedbackDraft, saveLocalFeedback, stageFeedbackArchive } from '../core/feedback.ts';
import type { FeedbackDraft, FeedbackEntry, StagedReport } from '../core/feedback.ts';

export type { FeedbackDraft, FeedbackEntry, StagedReport };

// Every report: kept in this browser (at once) or the server's whole archive.
function all(local: true): FeedbackEntry[];
function all(local: false): Promise<FeedbackEntry[]>;
function all(local: boolean): FeedbackEntry[] | Promise<FeedbackEntry[]> {
  return local ? readLocalFeedback() : feedbackArchive();
}

// The report board and the reports kept in this browser (core/feedback.ts), for Improvements and bugs.
export const feedback = {
  // Offline (a file, GitHub Pages or ?storage=local) the reports stay in this browser.
  isLocal: (): boolean => feedbackIsLocal(),
  newKey: (): string => feedbackKey(),
  readDraft: (): FeedbackDraft | null => readFeedbackDraft(),
  saveDraft: (draft: FeedbackDraft) => saveFeedbackDraft(draft),
  clearDraft: () => clearFeedbackDraft(),
  // The board: the recent reports, from the server or this browser.
  async board(local: boolean): Promise<FeedbackEntry[]> {
    if (local) return readLocalFeedback();
    const response = await fetch('/api/feedback');
    if (!response.ok) throw new Error();
    return (await response.json()).entries;
  },
  saveLocal: (entry: FeedbackEntry): FeedbackEntry[] => saveLocalFeedback(entry),
  publish: (entry: FeedbackEntry, key: string): Promise<void> => publishReport(entry, key),
  all,
  download: (entries: FeedbackEntry[]) => downloadJson('defterdar-feedback.json', entries),
  stage: (entries: unknown): Promise<StagedReport[]> => stageFeedbackArchive(entries),
  readLocal: (): FeedbackEntry[] => readLocalFeedback(),
  readFile: (file: File): Promise<unknown> => readFeedbackFile(file),
};
