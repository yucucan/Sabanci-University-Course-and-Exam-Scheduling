import { downloadJson } from '../core/app.ts';
import { clearFeedbackDraft, feedbackArchive, feedbackIsLocal, feedbackKey, publishReport, readFeedbackDraft, readFeedbackFile, readLocalFeedback, saveFeedbackDraft, saveLocalFeedback, stageFeedbackArchive } from '../core/feedback.js';

// The report board and the reports kept in this browser (feedback.js), for Improvements and bugs.
export const feedback = {
  // Offline (a file, GitHub Pages or ?storage=local) the reports stay in this browser.
  isLocal: () => feedbackIsLocal(),
  newKey: () => feedbackKey(),
  readDraft: () => readFeedbackDraft(),
  saveDraft: (draft) => saveFeedbackDraft(draft),
  clearDraft: () => clearFeedbackDraft(),
  // The board: the recent reports, from the server or this browser.
  async board(local) {
    if (local) return readLocalFeedback();
    const response = await fetch('/api/feedback');
    if (!response.ok) throw new Error();
    return (await response.json()).entries;
  },
  saveLocal: (entry) => saveLocalFeedback(entry),
  publish: (entry, key) => publishReport(entry, key),
  // Every report: kept in this browser (at once) or the server's whole archive.
  all: (local) => (local ? readLocalFeedback() : feedbackArchive()),
  download: (entries) => downloadJson('defterdar-feedback.json', entries),
  stage: (entries) => stageFeedbackArchive(entries),
  readLocal: () => readLocalFeedback(),
  readFile: (file) => readFeedbackFile(file),
};
