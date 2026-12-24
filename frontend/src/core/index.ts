// The workspace: its data, models, checks and actions, in the order the classic scripts loaded
// (each module imports only from those before it). The data scripts (data.js, catalog.js,
// sabanci.js, fall2026-data.js, workspace-schema.js) are still classic scripts in index.html.
import './app.ts';
import './workspace.ts';
import './occupancy.ts';
import './staff.ts';
import './planning.ts';
import './placement.ts';
import './edits.ts';
import './exams.ts';
import './records.ts';
import './shared.ts';
import './react-shell.ts';
