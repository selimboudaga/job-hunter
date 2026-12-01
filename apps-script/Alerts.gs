/**
 * JobHunter – job-alert emails (Gmail label "jobs/raw"), read by the pipeline's GmailAlert collector
 * (src/collectors/gmailalert.ts) through the web app actions 'listAlerts' and 'ackAlerts' (router in Code.gs).
 *
 * Flow: a Gmail filter puts LinkedIn / Indeed / Tanitjobs / Keejob / Glassdoor alert emails under "jobs/raw".
 * Each pipeline run lists the recent ones (HTML returned as is, parsed in Node). Messages older than 3 days are
 * then acknowledged: their threads move from "jobs/raw" to "jobs/processed" (nothing is deleted).
 *
 * Manual helpers (run from the editor): setupAlertLabels, debugSaveAlertSamples.
 * Uses toTunisIso_ (Sheet.gs), getUploadFolder_ and ClientError_ (Code.gs).
 */

var ALERTS_RAW_LABEL = 'jobs/raw';
var ALERTS_PROCESSED_LABEL = 'jobs/processed';
var ALERTS_MAX_HTML_CHARS = 400 * 1024;
var ALERTS_MAX_ACK_IDS = 500;

/**
 * Body: { maxMessages? (default 30, max 100), days? (default 7, max 60) }
 * -> { messages: [{ id, threadId, from, subject, date, html }] }, newest first.
 * The HTML has <head>, <style>, <script> and comments removed (size), then is capped at 400 KB.
 */
function listAlertsAction_(body) {
  var maxMessages = alertsIntParam_(body.maxMessages, 30, 1, 100);
  var days = alertsIntParam_(body.days, 7, 1, 60);
  var cutoff = Date.now() - days * 24 * 3600 * 1000;
  // newer_than works in whole days; the cutoff check below is exact.
  var query = 'label:' + alertsSearchLabel_(ALERTS_RAW_LABEL) + ' newer_than:' + days + 'd';
  var threads = GmailApp.search(query, 0, maxMessages); // each thread has >= 1 message: enough threads
  var all = [];
  threads.forEach(function (thread) {
    thread.getMessages().forEach(function (m) {
      if (m.getDate().getTime() >= cutoff && !m.isInTrash()) all.push({ thread: thread, message: m });
    });
  });
  all.sort(function (a, b) { return b.message.getDate().getTime() - a.message.getDate().getTime(); });
  return {
    messages: all.slice(0, maxMessages).map(function (x) {
      var m = x.message;
      return {
        id: m.getId(),
        threadId: x.thread.getId(),
        from: m.getFrom(),
        subject: m.getSubject(),
        date: toTunisIso_(m.getDate()),
        html: alertsCompactHtml_(m.getBody() || m.getPlainBody() || ''),
      };
    }),
  };
}

/**
 * Body: { messageIds: [...] } -> { acked: messages found, threads: threads moved }.
 * Moves each message's thread from "jobs/raw" to "jobs/processed" (labels created if missing). Unknown ids are skipped.
 */
function ackAlertsAction_(body) {
  var ids = body.messageIds;
  if (!Array.isArray(ids)) throw new ClientError_('messageIds must be an array');
  if (ids.length > ALERTS_MAX_ACK_IDS) throw new ClientError_('too many messageIds (max ' + ALERTS_MAX_ACK_IDS + ')');
  var labels = alertsEnsureLabels_();
  var seenThreads = {};
  var acked = 0;
  var moved = 0;
  ids.forEach(function (id) {
    if (typeof id !== 'string' || !/^[0-9a-zA-Z]{6,40}$/.test(id)) return;
    var message;
    try {
      message = GmailApp.getMessageById(id);
    } catch (_) {
      message = null; // deleted or unknown id
    }
    if (!message) return;
    acked++;
    var thread = message.getThread();
    var tid = thread.getId();
    if (seenThreads[tid]) return;
    seenThreads[tid] = true;
    thread.removeLabel(labels.raw);
    thread.addLabel(labels.processed);
    moved++;
  });
  return { acked: acked, threads: moved };
}

// --------------------------------------------------------------------------------------------- manual helpers

/** Run ONCE from the editor: creates the labels "jobs/raw" and "jobs/processed" (no-op if they exist). */
function setupAlertLabels() {
  var labels = alertsEnsureLabels_();
  Logger.log('Labels ready: ' + labels.raw.getName() + ', ' + labels.processed.getName() +
    '. Gmail search for the filter: label:' + alertsSearchLabel_(ALERTS_RAW_LABEL));
}

/**
 * Saves the full HTML of the 3 newest "jobs/raw" emails as .html files in the Drive folder
 * "JobHunter – Cover letters" so the parsers can be tuned on real samples. The files stay private in Selim's Drive.
 */
function debugSaveAlertSamples() {
  var threads = GmailApp.search('label:' + alertsSearchLabel_(ALERTS_RAW_LABEL), 0, 10);
  var messages = [];
  threads.forEach(function (t) { t.getMessages().forEach(function (m) { messages.push(m); }); });
  messages.sort(function (a, b) { return b.getDate().getTime() - a.getDate().getTime(); });
  messages = messages.slice(0, 3);
  if (messages.length === 0) {
    Logger.log('No email under ' + ALERTS_RAW_LABEL + ' yet.');
    return;
  }
  var folder = getUploadFolder_();
  messages.forEach(function (m) {
    var sender = String(m.getFrom()).replace(/^.*<|>.*$/g, '').replace(/[^A-Za-z0-9.@_-]+/g, '-');
    var name = 'alert-sample ' + toTunisIso_(m.getDate()).slice(0, 16).replace(/:/g, '-') + ' ' + sender + '.html';
    var html = '<!-- From: ' + alertsHtmlComment_(m.getFrom()) + ' | Subject: ' + alertsHtmlComment_(m.getSubject()) +
      ' | Date: ' + toTunisIso_(m.getDate()) + ' | id: ' + m.getId() + ' -->\n' + (m.getBody() || m.getPlainBody() || '');
    var file = folder.createFile(Utilities.newBlob(html, 'text/html', name));
    Logger.log('Saved ' + name + ' -> ' + file.getUrl());
  });
}

// --------------------------------------------------------------------------------------------- private helpers

/** Gmail search writes a nested label "jobs/raw" as "jobs-raw" (slashes and spaces become hyphens). */
function alertsSearchLabel_(name) {
  return String(name).toLowerCase().replace(/[\/\s]+/g, '-');
}

function alertsEnsureLabels_() {
  // parent first, so Gmail shows raw/processed nested under "jobs"
  var parent = ALERTS_RAW_LABEL.split('/')[0];
  if (!GmailApp.getUserLabelByName(parent)) GmailApp.createLabel(parent);
  return {
    raw: GmailApp.getUserLabelByName(ALERTS_RAW_LABEL) || GmailApp.createLabel(ALERTS_RAW_LABEL),
    processed: GmailApp.getUserLabelByName(ALERTS_PROCESSED_LABEL) || GmailApp.createLabel(ALERTS_PROCESSED_LABEL),
  };
}

function alertsIntParam_(v, dflt, min, max) {
  var n = Number(v);
  if (v === undefined || v === null || v === '' || !isFinite(n)) return dflt;
  return Math.max(min, Math.min(max, Math.floor(n)));
}

/** Drops what the parsers never read (head, CSS, scripts, comments), then caps the size. */
function alertsCompactHtml_(html) {
  var s = String(html)
    .replace(/<head[\s>][\s\S]*?<\/head>/gi, '')
    .replace(/<style[\s>][\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s>][\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '');
  return s.length > ALERTS_MAX_HTML_CHARS ? s.slice(0, ALERTS_MAX_HTML_CHARS) : s;
}

function alertsHtmlComment_(s) {
  return String(s || '').replace(/--/g, '- -').replace(/[\r\n]+/g, ' ');
}
