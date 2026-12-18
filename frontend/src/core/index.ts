// The workspace: its data, models, checks and actions, in the order the classic scripts loaded
// (each module imports only from those before it). The data scripts (data.js, catalog.js,
// sabanci.js, fall2026-data.js, workspace-schema.js) are still classic scripts in index.html.
import './app.ts';
import './workspace.js';
import './occupancy.js';
import './staff.js';
import './planning.js';
import './schedule-review.js';
import './spreadsheet-io.js';
import './exams.js';
import './feedback.js';
import './records.js';
import './proposal.js';
import './shared.js';
import './react-shell.ts';
import './ui-enhancements.js';
