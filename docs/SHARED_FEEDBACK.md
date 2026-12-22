# Improvements and bugs on a local installation

> The site no longer has this page. The API (`/api/feedback`), the stored reports and the commands below remain.

Open **Improvements and bugs** in the running application. Anyone using that local installation can post a bug or improvement. Each report contains its category, summary, details and creation time. A browser that opens the standalone HTML file can keep personal feedback locally and later import it into a running installation.

**Download all feedback (JSON)** retrieves the full visible archive, including reports beyond the recent list. Reports created during a download appear in the next export. The API reuses a submission ID on retry and rejects reuse with different content. The recent list shows 50 records. Archive pages contain up to 100. The database limits a client address to 30 new reports in ten minutes. Browser profiles on one computer share the loopback address.

To move feedback from a different computer, export its board, open the import section on the destination, select the file, review the entries and publish the selection. A full database backup also includes feedback, including hidden entries.

To moderate a report in the embedded database, stop the local server with Ctrl+C. From the repository root run the appropriate command and restart the server.

```powershell
npm run feedback:moderate -- 42 hide
npm run feedback:moderate -- 42 restore
npm start
```

Use the numeric report ID from the archive. Hiding removes the report from public board queries while retaining its database record. [Installation and recovery guide](./LOCAL_IMPLEMENTATION.md)
