import { classic } from '../classic.js';

// The report board and the reports kept in this browser (feedback.js), for Improvements and bugs.
export const feedback = {
  // Offline (a file, GitHub Pages or ?storage=local) the reports stay in this browser.
  isLocal: () => classic.feedbackIsLocal(),
  newKey: () => classic.feedbackKey(),
  readDraft: () => classic.readFeedbackDraft(),
  saveDraft: (draft) => classic.saveFeedbackDraft(draft),
  clearDraft: () => classic.clearFeedbackDraft(),
  // The board: the recent reports, from the server or this browser.
  async board(local) {
    if (local) return classic.readLocalFeedback();
    const response = await fetch('/api/feedback');
    if (!response.ok) throw new Error();
    return (await response.json()).entries;
  },
  saveLocal: (entry) => classic.saveLocalFeedback(entry),
  publish: (entry, key) => classic.publishReport(entry, key),
  // Every report: kept in this browser (at once) or the server's whole archive.
  all: (local) => (local ? classic.readLocalFeedback() : classic.feedbackArchive()),
  download: (entries) => classic.downloadJson('defterdar-feedback.json', entries),
  stage: (entries) => classic.stageFeedbackArchive(entries),
  readLocal: () => classic.readLocalFeedback(),
  readFile: (file) => classic.readFeedbackFile(file),
};
