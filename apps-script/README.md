# Apps Script web app (PDF upload to Drive)

GitHub Actions POSTs each cover-letter PDF here; the script runs as you and saves it in
Drive folder **JobHunter – Cover letters** (created on first upload). No Drive API, no service account.

## Deploy (once)

1. Open the JobHunter Google Sheet → **Extensions → Apps Script**.
2. **Project Settings** (gear) → tick **Show "appsscript.json" manifest file in editor**.
3. **Editor** → replace `Code.gs` with `apps-script/Code.gs`, and `appsscript.json` with `apps-script/appsscript.json` → **Save**.
4. Select function **`setupUploadToken`** → **Run** → authorize (Advanced → Go to project → Allow).
   Copy the logged `APPS_SCRIPT_TOKEN=…` line (shown only once).
5. Select **`testUpload`** → **Run** → the log shows a Drive URL (a test PDF in "JobHunter – Cover letters").
6. **Deploy → New deployment** → type **Web app** → Execute as: **Me** · Who has access: **Anyone** → **Deploy**.
   Copy the **Web app URL** (ends with `/exec`).
7. Check it: open the URL in a browser → `{"ok":true,"service":"jobhunter"}`.
8. GitHub repo → **Settings → Secrets and variables → Actions** → add:
   - `APPS_SCRIPT_URL` = the `/exec` URL
   - `APPS_SCRIPT_TOKEN` = the token from step 4
9. Add the same two lines to your local `.env`:
   ```
   APPS_SCRIPT_URL=https://script.google.com/macros/s/…/exec
   APPS_SCRIPT_TOKEN=…
   ```

## After editing Code.gs

**Deploy → Manage deployments** → edit (pencil) → Version: **New version** → **Deploy**.
The `/exec` URL stays the same; without this step it keeps serving the old code.

## Notes

- "Anyone" access is required for a server-to-server POST; every request is checked against the token
  (Script Property `UPLOAD_TOKEN`). Lost or leaked token: run `rotateUploadToken`, update both secrets.
- Scope `https://www.googleapis.com/auth/drive`: DriveApp needs the full Drive scope (the narrower `drive.file`
  is not enough for DriveApp, nor for reading the CV PDFs you upload yourself, which the sender will attach).
- Limits: PDF only, < 5 MB.
