# JobHunter – Apps Script (bound to the JobHunter Sheet)

Runs as Selim. Files (all share one global scope):

| File | What it does |
|---|---|
| `Code.gs` | Web app router (`doPost`/`doGet`, token-protected), PDF upload to Drive, triggers, token helpers |
| `Sheet.gs` | Shared helpers: read/write tabs by column name, rows by id, config reader |
| `Sender.gs` | `sendQueued()`: sends due application emails from Gmail with the CV (+ cover letter) attached |
| `Tracker.gs` | `trackApplications()`: replies, bounces, 1 follow-up after 7 days, Closed after 14 |
| `Digest.gs` | `sendDigest()`: daily summary email at 20:00 Tunis time |
| `Alerts.gs` | `listAlerts` / `ackAlerts` web actions: job-alert emails (label `jobs/raw`) for the pipeline |
| `Dispatch.gs` | Starts the GitHub pipeline at 06:17 / 11:17 / 15:17 / 19:17 Tunis (GitHub's own cron never fired), from `every30Minutes` |
| `appsscript.json` | Manifest: scopes, Gmail advanced service, web app settings |

Safeguards: `dry_run` (config) TRUE = nothing is ever emailed; `daily_cap` (8/day incl. follow-ups); business hours in
the company's time zone; 1 application per company per `company_cooldown_days`; a job changed away from `Queued`
in the Sheet/UI is never sent.

## First install (upload endpoint)
1. Sheet → Extensions → Apps Script → Project Settings → tick "Show appsscript.json manifest file in editor".
2. Paste `Code.gs` and `appsscript.json` → Save.
3. Run `setupUploadToken` → authorize → copy the logged `APPS_SCRIPT_TOKEN=…` (shown once).
4. Run `testUpload` → a Drive link is logged.
5. Deploy → New deployment → Web app, Execute as **Me**, Access **Anyone** → copy the `/exec` URL.
6. GitHub secrets + `.env`: `APPS_SCRIPT_URL`, `APPS_SCRIPT_TOKEN`.

## Step 5 install (sender, tracker, digest, alerts)
1. Replace `Code.gs` and `appsscript.json`; add the files `Sheet.gs`, `Sender.gs`, `Tracker.gs`, `Digest.gs`, `Alerts.gs`
   (＋ next to "Files" → Script; name them exactly, without ".gs") → Save.
2. Run `testSendToSelf` → authorize the new permissions (Gmail, Sheet, triggers) → you receive one email with your CVs attached.
3. Run `setupAlertLabels` → labels `jobs/raw` and `jobs/processed` appear in Gmail.
4. Run `setupTriggers` → every 30 min (send + track) and daily digest at `digest_hour`.
5. Run `previewDigest` → the log shows today's digest (nothing is sent).
6. Deploy → **Manage deployments** → edit (pencil) → Version: **New version** → Deploy (the `/exec` URL stays the same).
   Needed after ANY code change, otherwise the web app keeps the old code.

## Pipeline starter (Dispatch.gs)
1. GitHub → Settings → Developer settings → Personal access tokens → **Fine-grained tokens** → Generate new token:
   name `jobhunter-dispatch`, expiration 1 year, Repository access **Only select repositories** → `job-hunter`,
   Permissions → Repository → **Actions: Read and write** → Generate → copy the token.
2. Apps Script → Project Settings → Script Properties → Add property `GITHUB_TOKEN` = the token → Save.
3. Add the file `Dispatch.gs`, replace `Code.gs` and `appsscript.json` → Save.
4. Run `testDispatch` → authorize (new permission: connect to an external service) → log says "Pipeline started".
5. Deploy → Manage deployments → edit → New version → Deploy.
`every30Minutes` then starts the pipeline once per slot; a run started < 2 h earlier (cron backup, manual) is not doubled.

## Gmail filter for job alerts
Gmail → search bar options → From:
`jobalerts-noreply@linkedin.com OR alert@indeed.com OR jobalert.indeed.com OR tanitjobs.com OR keejob.com OR glassdoor.com`
→ Create filter → Apply the label `jobs/raw` (optionally Skip the Inbox) → tick "Also apply filter to matching conversations".
Do not add `jobs-noreply@linkedin.com`: it also sends "application viewed" emails.

After a few alerts arrived: run `debugSaveAlertSamples` (saves 3 real alert emails as .html in the Drive folder) so the
parsers can be checked against real emails.
