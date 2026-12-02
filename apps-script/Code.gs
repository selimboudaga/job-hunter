/**
 * JobHunter – Apps Script bound to Selim's Google Sheet (V8 runtime). Runs as Selim.
 *
 * Sections (add new ones below, keep each self-contained):
 *   1. Web app router     doPost / doGet: token-protected endpoint called by GitHub Actions.
 *   2. PDF upload         saves a cover-letter PDF in Drive folder "JobHunter – Cover letters".
 *   3. Manual helpers     setupUploadToken, rotateUploadToken, testUpload (run from the editor).
 *   (next build step: sender, reply tracking, follow-ups, digest)
 *
 * Script Properties used:
 *   UPLOAD_TOKEN      shared secret, same value as the GitHub secret APPS_SCRIPT_TOKEN (set by setupUploadToken)
 *   UPLOAD_FOLDER_ID  cached id of the Drive folder (created on first upload)
 *
 * OAuth scope: https://www.googleapis.com/auth/drive (see appsscript.json). DriveApp is documented for the full
 * "drive" scope only; "drive.file" would also not let the sender (next step) read the CV PDFs that Selim uploaded
 * himself. Sender scopes (Gmail, Sheet) will be added to the manifest in that step.
 */

// ============================================================================================
// 1. Web app router
// ============================================================================================

var PROP_UPLOAD_TOKEN = 'UPLOAD_TOKEN';
var PROP_UPLOAD_FOLDER_ID = 'UPLOAD_FOLDER_ID';

/** Actions accepted by doPost. Body: { token, action?, ... }; action defaults to 'uploadPdf'. */
var WEB_ACTIONS = {
  uploadPdf: function (b) { return uploadPdfAction_(b); },
  // Job-alert emails (Gmail label jobs/raw), implemented in Alerts.gs, called by the pipeline's GmailAlert collector
  listAlerts: function (b) { return listAlertsAction_(b); },
  ackAlerts: function (b) { return ackAlertsAction_(b); },
};

/** Errors whose message is safe to return to the caller (validation, auth). */
function ClientError_(message) {
  this.name = 'ClientError';
  this.message = message;
}
ClientError_.prototype = Object.create(Error.prototype);

function doPost(e) {
  try {
    var body = parseJsonBody_(e);
    checkToken_(body.token);
    var action = body.action || 'uploadPdf';
    var handler = Object.prototype.hasOwnProperty.call(WEB_ACTIONS, action) ? WEB_ACTIONS[action] : null;
    if (!handler) throw new ClientError_('unknown action');
    var result = handler(body);
    result.ok = true;
    return json_(result);
  } catch (err) {
    if (err instanceof ClientError_) return json_({ ok: false, error: err.message });
    // Unexpected (Drive quota, etc.): log the message only; the request body (token, PDF) is never logged.
    console.error('doPost failed: ' + (err && err.message ? err.message : String(err)));
    return json_({ ok: false, error: 'server error: ' + (err && err.message ? err.message : 'unknown') });
  }
}

/** Health check: opening the /exec URL in a browser shows {"ok":true,"service":"jobhunter"}. */
function doGet() {
  return json_({ ok: true, service: 'jobhunter' });
}

function json_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

function parseJsonBody_(e) {
  if (!e || !e.postData || typeof e.postData.contents !== 'string') throw new ClientError_('missing body');
  try {
    var body = JSON.parse(e.postData.contents);
  } catch (_) {
    throw new ClientError_('body is not JSON');
  }
  if (!body || typeof body !== 'object') throw new ClientError_('body is not a JSON object');
  return body;
}

/** Rejects when UPLOAD_TOKEN is unset or differs. Compares SHA-256 digests in constant time (length-independent). */
function checkToken_(token) {
  var expected = PropertiesService.getScriptProperties().getProperty(PROP_UPLOAD_TOKEN);
  if (!expected) throw new ClientError_('server not configured (run setupUploadToken)');
  if (typeof token !== 'string' || !token) throw new ClientError_('unauthorized');
  var a = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, token, Utilities.Charset.UTF_8);
  var b = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, expected, Utilities.Charset.UTF_8);
  var diff = 0;
  for (var i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  if (diff !== 0) throw new ClientError_('unauthorized');
}

// ============================================================================================
// 2. PDF upload
// ============================================================================================

var UPLOAD_FOLDER_NAME = 'JobHunter – Cover letters';
var UPLOAD_MAX_BYTES = 5 * 1024 * 1024;

/** Body: { fileName, mimeType: 'application/pdf', dataBase64 } -> { fileId, url } */
function uploadPdfAction_(body) {
  if (body.mimeType !== 'application/pdf') throw new ClientError_('mimeType must be application/pdf');
  var data = body.dataBase64;
  if (typeof data !== 'string' || !data) throw new ClientError_('dataBase64 missing');
  if (data.length > Math.ceil(UPLOAD_MAX_BYTES / 3) * 4 + 4) throw new ClientError_('file too large (max 5 MB)');
  var bytes;
  try {
    bytes = Utilities.base64Decode(data);
  } catch (_) {
    throw new ClientError_('dataBase64 is not valid base64');
  }
  if (bytes.length === 0 || bytes.length >= UPLOAD_MAX_BYTES) throw new ClientError_('file too large (max 5 MB)');
  // "%PDF-" magic bytes
  if (bytes.length < 5 || bytes[0] !== 0x25 || bytes[1] !== 0x50 || bytes[2] !== 0x44 || bytes[3] !== 0x46 || bytes[4] !== 0x2d) {
    throw new ClientError_('not a PDF');
  }
  var blob = Utilities.newBlob(bytes, 'application/pdf', sanitizeFileName_(body.fileName));
  var file = savePdf_(blob);
  return { fileId: file.getId(), url: file.getUrl() };
}

/** Saves a PDF blob in the upload folder (private, owned by Selim) and returns the DriveApp File. */
function savePdf_(blob) {
  return getUploadFolder_().createFile(blob);
}

/** The upload folder: created once, its id cached in Script Properties (recreated if deleted or trashed). */
function getUploadFolder_() {
  var props = PropertiesService.getScriptProperties();
  var folder = folderById_(props.getProperty(PROP_UPLOAD_FOLDER_ID));
  if (folder) return folder;
  var lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    folder = folderById_(props.getProperty(PROP_UPLOAD_FOLDER_ID)); // created by a concurrent request?
    if (!folder) {
      folder = DriveApp.createFolder(UPLOAD_FOLDER_NAME);
      props.setProperty(PROP_UPLOAD_FOLDER_ID, folder.getId());
    }
    return folder;
  } finally {
    lock.releaseLock();
  }
}

function folderById_(id) {
  if (!id) return null;
  try {
    var f = DriveApp.getFolderById(id);
    return f.isTrashed() ? null : f;
  } catch (_) {
    return null;
  }
}

function sanitizeFileName_(name) {
  var s = String(name || '')
    .replace(/[\u0000-\u001f\u007f\/\\:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.pdf$/i, '')
    .replace(/^[\s.\-]+|[\s.\-]+$/g, '');
  if (!s) s = 'cover-letter';
  return s.slice(0, 116) + '.pdf';
}

// ============================================================================================
// 3. Triggers (CONTRACT: Sender.gs defines sendQueued(), Tracker.gs trackApplications(), Digest.gs sendDigest())
// ============================================================================================

/** Run ONCE from the editor (and again after changing digest_hour): installs the two time-driven triggers. */
function setupTriggers() {
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (['every30Minutes', 'dailyDigest'].indexOf(t.getHandlerFunction()) >= 0) ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('every30Minutes').timeBased().everyMinutes(30).create();
  var hour = getConfig_().number('digest_hour', 20);
  ScriptApp.newTrigger('dailyDigest').timeBased().atHour(hour).nearMinute(0).everyDays(1).inTimezone('Africa/Tunis').create();
  Logger.log('Triggers installed: every30Minutes (send + track), dailyDigest at ' + hour + ':00 Tunis time.');
}

/**
 * Every 30 min: start the GitHub pipeline at its daily slots (Dispatch.gs), then send due emails and track
 * replies / follow-ups / closing. Never overlaps itself. A dispatch failure never blocks sending.
 */
function every30Minutes() {
  try {
    Logger.log(maybeDispatchPipeline_(new Date()));
  } catch (e) {
    Logger.log('Pipeline dispatch failed (retried in 30 min): ' + (e && e.message ? e.message : e));
  }
  withLock_(function () {
    sendQueued();
    trackApplications();
  });
}

/** Every day at digest_hour: summary email to Selim. */
function dailyDigest() {
  sendDigest();
}

// ============================================================================================
// 4. Manual helpers (run from the Apps Script editor)
// ============================================================================================

/** Run ONCE: creates UPLOAD_TOKEN and logs it once. Copy it to GitHub secret APPS_SCRIPT_TOKEN and .env. */
function setupUploadToken() {
  var props = PropertiesService.getScriptProperties();
  if (props.getProperty(PROP_UPLOAD_TOKEN)) {
    Logger.log('UPLOAD_TOKEN is already set (not shown again). To replace it, run rotateUploadToken().');
    return;
  }
  rotateUploadToken();
}

/** Replaces UPLOAD_TOKEN (the old one stops working immediately) and logs the new one once. */
function rotateUploadToken() {
  var token = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
  PropertiesService.getScriptProperties().setProperty(PROP_UPLOAD_TOKEN, token);
  Logger.log('APPS_SCRIPT_TOKEN=' + token);
  Logger.log('Copy this line into the GitHub secret APPS_SCRIPT_TOKEN and your local .env. It will not be shown again.');
}

/**
 * Confirms Drive access: saves a tiny hand-written PDF in the upload folder and logs its URL.
 * (No text -> PDF conversion: Apps Script cannot convert text/plain to PDF.)
 */
function testUpload() {
  var file = savePdf_(Utilities.newBlob(minimalPdf_('JobHunter test upload ' + new Date().toISOString()), 'application/pdf', 'JobHunter test upload.pdf'));
  Logger.log('OK: ' + file.getName() + ' (' + file.getSize() + ' bytes) -> ' + file.getUrl());
}

/** A valid one-page PDF showing one line of ASCII text (with a correct xref table). */
function minimalPdf_(text) {
  var safe = String(text).replace(/[^\x20-\x7e]/g, '?').replace(/([\\()])/g, '\\$1');
  var stream = 'BT /F1 14 Tf 40 120 Td (' + safe + ') Tj ET';
  var objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 200] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  var pdf = '%PDF-1.4\n';
  var offsets = [];
  for (var i = 0; i < objects.length; i++) {
    offsets.push(pdf.length);
    pdf += (i + 1) + ' 0 obj\n' + objects[i] + '\nendobj\n';
  }
  var xref = pdf.length;
  pdf += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
  for (var j = 0; j < offsets.length; j++) pdf += ('0000000000' + offsets[j]).slice(-10) + ' 00000 n \n';
  pdf += 'trailer\n<< /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n';
  return pdf;
}
