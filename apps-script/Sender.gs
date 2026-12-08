/**
 * Sender: sends the application emails queued by the pipeline (src/pipeline/apply.ts).
 *
 * sendQueued() (called every 30 min by every30Minutes() in Code.gs, inside the script lock):
 *   candidates = applications rows with channel 'email', send_status 'Pending', send_after <= now (oldest first)
 *   per row, in this order:
 *     job missing / job status not 'Queued' / job linked to another application -> Cancelled (job untouched)
 *     another application of the same company Sent within company_cooldown_days     -> Cancelled, job Review
 *     outside business hours in the company's time zone                             -> left Pending (next run)
 *     daily cap reached (Sent/DryRun today + follow-ups today), run limit, mail quota -> left Pending
 *     bad recipient / empty subject or body / failed checks / CV or cover letter unreadable -> Failed, job Review
 *     dry_run TRUE  -> DryRun (sent_at now), job Review: nothing is emailed (CV + cover letter are still loaded,
 *                      so a broken link shows up during the dry run)
 *     dry_run FALSE -> sent from Selim's Gmail with the CV (+ cover letter PDF if the posting asked for one) attached;
 *                      application Sent + Gmail ids + followup_due_at, job Sent, contact added/updated.
 *                      The HTML part ends with his Gmail signature (the one set "for new emails"), in place of the
 *                      text name/phone/LinkedIn lines it already shows; no signature readable -> plain text as stored.
 *   A per-row error marks that row Failed and the run continues; sendQueued never throws.
 *
 * Duplicate-send guard: right after Gmail accepts a message, its ids are stored in Script Property
 * SENDER_SENT_<application id> until the Sheet row says Sent. If the Sheet write fails, the next run finalizes the
 * row from that property instead of sending again.
 *
 * Manual helper: testSendToSelf() emails you (only you) your CV PDFs to check the attachments.
 * Private helpers are prefixed `sender` (all .gs files share one global scope).
 */

var SENDER_FROM_NAME_ = 'Selim Boudagga';
var SENDER_MIN_MAIL_QUOTA_ = 5;
var SENDER_PROP_PREFIX_ = 'SENDER_SENT_';
var SENDER_EMAIL_RE_ = /^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/;
var SENDER_DAY_INDEX_ = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 }; // formatDate 'u'
var SENDER_CV_NAMES_ = { en: 'CV_Selim_Boudagga_EN.pdf', fr: 'CV_Selim_Boudagga_FR.pdf' };
var SENDER_CL_NAMES_ = { en: 'Cover_Letter_Selim_Boudagga.pdf', fr: 'Lettre_de_motivation_Selim_Boudagga.pdf' };
var SENDER_DEFAULT_TZ_ = 'Africa/Tunis';
var SENDER_MAX_ERROR_LEN_ = 400;

// ============================================================================================
// Public
// ============================================================================================

/** Sends (or dry-runs) the due queued emails. Returns the run summary (also logged). Never throws. */
function sendQueued() {
  var stats = { sent: 0, dryRun: 0, cancelled: 0, failed: 0, skipped: 0, skipReasons: {} };
  try {
    senderRun_(stats);
  } catch (err) {
    stats.error = senderErr_(err);
    console.error('sendQueued aborted: ' + stats.error);
  }
  var skips = Object.keys(stats.skipReasons).map(function (k) { return k + ' ' + stats.skipReasons[k]; }).join(', ');
  console.log(
    'sendQueued: sent ' + stats.sent + ', dry-run ' + stats.dryRun + ', cancelled ' + stats.cancelled + ', failed ' + stats.failed +
      ', skipped ' + stats.skipped + (skips ? ' (' + skips + ')' : '') + (stats.error ? ', ERROR: ' + stats.error : '')
  );
  return stats;
}

/**
 * Run from the editor: emails YOU (the script owner) one message with your CV PDF(s) attached (cv_link_en and
 * cv_link_fr), exactly as the sender attaches them. Nobody else is contacted; the Sheet is not changed.
 */
function testSendToSelf() {
  var to = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail();
  if (!to) throw new Error('Cannot read your email address (Session.getActiveUser().getEmail() is empty).');
  var cfg = getConfig_();
  var blobs = [];
  var attached = [];
  var problems = [];
  ['en', 'fr'].forEach(function (lang) {
    var link = cfg.string('cv_link_' + lang, '');
    if (!link) {
      problems.push('cv_link_' + lang + ' is empty in config');
      return;
    }
    try {
      var blob = senderLoadPdf_(link, SENDER_CV_NAMES_[lang], 'CV (' + lang + ', cv_link_' + lang + ')');
      blobs.push(blob);
      attached.push(blob.getName() + ' (' + blob.getBytes().length + ' bytes)');
    } catch (err) {
      problems.push(senderErr_(err));
    }
  });
  if (blobs.length === 0) throw new Error('No CV could be attached: ' + problems.join('; '));
  var body =
    'JobHunter test: this is how your CV is attached to application emails.\n\n' +
    'Attached:\n- ' + attached.join('\n- ') + '\n' +
    (problems.length ? '\nProblems:\n- ' + problems.join('\n- ') + '\n' : '');
  var message = GmailApp.createDraft(to, 'JobHunter test – CV attachment', body, { name: SENDER_FROM_NAME_, attachments: blobs }).send();
  Logger.log('Sent to ' + to + ' with ' + attached.join(', ') + ' (Gmail message ' + message.getId() + ').');
  if (problems.length) Logger.log('Problems: ' + problems.join('; '));
}

// ============================================================================================
// Run
// ============================================================================================

function senderRun_(stats) {
  var now = new Date();
  var cfg = getConfig_();
  var ctx = {
    now: now,
    nowIso: toTunisIso_(now),
    today: senderTunisDate_(now),
    dryRun: cfg.bool('dry_run', true),
    cap: Math.max(0, Math.floor(cfg.number('daily_cap', 8))),
    cooldownMs: Math.max(0, cfg.number('company_cooldown_days', 30)) * 86400000,
    followupMs: Math.max(0, cfg.number('followup_after_days', 7)) * 86400000,
    hours: senderHours_(cfg.string('business_hours_start', '09:00'), cfg.string('business_hours_end', '17:00')),
    days: senderDays_(cfg.list('business_days', ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'])),
    configTz: cfg.string('timezone', SENDER_DEFAULT_TZ_),
    cvLinks: { en: cfg.string('cv_link_en', ''), fr: cfg.string('cv_link_fr', '') },
    props: PropertiesService.getScriptProperties(),
    apps: readTable_('applications').rows,
    jobById: {},
    contacts: null, // loaded on the first real send
    attempts: 0,
    // spontaneous applications (approved by Selim in the app): their own daily cap, no job, no follow-up
    spontCap: Math.max(0, Math.floor(cfg.number('spontaneous_daily_cap', 10))),
    spontAttempts: 0,
  };
  readTable_('jobs').rows.forEach(function (j) { ctx.jobById[senderStr_(j.id)] = j; });
  ctx.usedToday = senderCountToday_(ctx.apps, ctx.today);
  ctx.spontUsedToday = senderCountToday_(ctx.apps, ctx.today, 'spontaneous');

  var candidates = [];
  ctx.apps.forEach(function (a) {
    var channel = senderStr_(a.channel);
    if ((channel !== 'email' && channel !== 'spontaneous') || senderStr_(a.send_status) !== 'Pending') return;
    var at = parseIso_(senderStr_(a.send_after));
    if (!at) return senderSkip_(stats, 'no send_after');
    if (at.getTime() > now.getTime()) return senderSkip_(stats, 'not due');
    candidates.push({ app: a, at: at.getTime() });
  });
  candidates.sort(function (x, y) { return x.at - y.at; });

  candidates.forEach(function (c) {
    var outcome;
    try {
      outcome = senderProcess_(c.app, ctx);
    } catch (err) {
      outcome = senderFail_(c.app, ctx, senderErr_(err));
    }
    if (outcome.indexOf('skipped:') === 0) senderSkip_(stats, outcome.slice(8));
    else stats[outcome]++;
  });
}

/** One application. Returns 'sent' | 'dryRun' | 'cancelled' | 'failed' | 'skipped:<reason>'. */
function senderProcess_(app, ctx) {
  var appId = senderStr_(app.id);
  var spont = senderStr_(app.channel) === 'spontaneous';
  var job = spont ? null : ctx.jobById[senderStr_(app.job_id)] || null;

  // A previous run sent it but could not write the Sheet: finalize, never send twice.
  var pending = ctx.props.getProperty(SENDER_PROP_PREFIX_ + appId);
  if (pending) {
    var info;
    try {
      info = JSON.parse(pending);
    } catch (_) {
      info = { sentAt: ctx.nowIso, messageId: '', threadId: '' };
    }
    console.warn('Application ' + appId + ' was already sent (' + info.sentAt + '): finalizing the Sheet rows only.');
    senderFinalizeSent_(app, job, info, ctx);
    if (senderTunisDate_(parseIso_(info.sentAt) || ctx.now) === ctx.today) {
      if (spont) ctx.spontUsedToday++;
      else ctx.usedToday++;
    }
    return 'sent';
  }

  // 1. still wanted? (a spontaneous application has no job: Selim's approval is the check)
  if (!spont) {
    if (!job) return senderCancel_(app, null, ctx, 'job not found (job_id ' + senderStr_(app.job_id) + ')');
    var jobStatus = senderStr_(job.status);
    if (jobStatus !== 'Queued') return senderCancel_(app, null, ctx, 'job status is ' + (jobStatus || 'empty'));
    var linked = senderStr_(job.application_id);
    if (linked && linked !== appId) return senderCancel_(app, null, ctx, 'job is linked to another application (' + linked + ')');
  }

  // 2. company cooldown
  var cooldown = senderCooldown_(app, ctx);
  if (cooldown) return senderCancel_(app, job, ctx, 'company cooldown: ' + cooldown);

  // 3. business hours in the company's time zone (Tunisian companies for spontaneous applications)
  var tz = job && senderValidTz_(job.company_timezone) ? senderStr_(job.company_timezone) : senderValidTz_(ctx.configTz) ? ctx.configTz : SENDER_DEFAULT_TZ_;
  if (!senderInBusinessHours_(ctx.now, tz, ctx.hours, ctx.days)) return 'skipped:outside business hours';

  // 4. limits (separate budgets: daily_cap for job emails, spontaneous_daily_cap for spontaneous ones)
  if (spont) {
    if (ctx.spontUsedToday >= ctx.spontCap) return 'skipped:spontaneous daily cap';
    if (ctx.spontAttempts >= ctx.spontCap) return 'skipped:run limit';
  } else {
    if (ctx.usedToday >= ctx.cap) return 'skipped:daily cap';
    if (ctx.attempts >= ctx.cap) return 'skipped:run limit';
  }
  if (!ctx.dryRun && senderQuotaLow_(ctx)) return 'skipped:mail quota';
  if (spont) ctx.spontAttempts++;
  else ctx.attempts++;

  // 5. content + attachments (also in dry run, so a broken CV link shows up before going live)
  var to = senderStr_(app.to_email);
  if (!SENDER_EMAIL_RE_.test(to)) return senderFail_(app, ctx, 'invalid to_email "' + to + '"', job);
  var subject = String(app.subject === undefined || app.subject === null ? '' : app.subject);
  var body = String(app.body === undefined || app.body === null ? '' : app.body);
  if (!subject.trim()) return senderFail_(app, ctx, 'empty subject', job);
  if (!body.trim()) return senderFail_(app, ctx, 'empty body', job);
  var checks = senderStr_(app.checks);
  if (checks) return senderFail_(app, ctx, 'pre-send checks failed: ' + checks, job);

  var attachments;
  try {
    attachments = senderAttachments_(app, ctx);
  } catch (err) {
    return senderFail_(app, ctx, senderErr_(err), job);
  }
  var names = attachments.map(function (b) { return b.getName(); }).join(', ');

  // 6. dry run
  if (ctx.dryRun) {
    senderUpdateApp_(app, { send_status: 'DryRun', sent_at: ctx.nowIso, error: '' });
    if (job) senderUpdateJob_(job, { status: 'Review', updated_at: ctx.nowIso });
    if (spont) ctx.spontUsedToday++;
    else ctx.usedToday++;
    console.log('DRY RUN (not sent): to ' + to + ' | "' + subject + '" | ' + names + ' | ' + senderStr_(app.company) + ' (' + tz + ')');
    return 'dryRun';
  }

  // 7. real send (with Selim's Gmail signature when it can be read; plain text signature otherwise)
  var signed = senderSign_(body, senderSignature_(ctx));
  var options = { name: SENDER_FROM_NAME_, attachments: attachments };
  if (signed.html) options.htmlBody = signed.html;
  var draft = GmailApp.createDraft(to, subject, signed.text, options);
  var message;
  try {
    message = draft.send();
  } catch (err) {
    try { draft.deleteDraft(); } catch (_) { /* best effort */ }
    return senderFail_(app, ctx, 'Gmail send failed: ' + senderErr_(err), job);
  }
  if (spont) ctx.spontUsedToday++;
  else ctx.usedToday++;
  var sentInfo = { sentAt: toTunisIso_(new Date()), messageId: '', threadId: '' };
  try {
    sentInfo.messageId = message.getId();
    sentInfo.threadId = message.getThread().getId();
  } catch (err) {
    console.warn('Sent to ' + to + ' but could not read the Gmail ids: ' + senderErr_(err));
  }
  ctx.props.setProperty(SENDER_PROP_PREFIX_ + senderStr_(app.id), JSON.stringify(sentInfo));
  try {
    senderFinalizeSent_(app, job, sentInfo, ctx);
  } catch (err) {
    console.error('SENT to ' + to + ' but the Sheet update failed (' + senderErr_(err) + '); the next run finalizes it without resending.');
  }
  console.log('Sent: to ' + to + ' | "' + subject + '" | ' + names);
  return 'sent';
}

// ============================================================================================
// Gmail signature
// ============================================================================================

/**
 * Selim's Gmail signature (HTML) for his main address: the one Gmail inserts in NEW emails
 * (Settings > General > Signature > "For new emails use"). Read once per run with the Gmail advanced service
 * (already enabled for the follow-ups). '' if there is none or it cannot be read: the email then keeps its
 * plain text signature.
 */
function senderSignature_(ctx) {
  if (ctx.signature !== undefined) return ctx.signature;
  ctx.signature = '';
  try {
    if (typeof Gmail === 'undefined' || !Gmail.Users || !Gmail.Users.Settings) throw new Error('Gmail advanced service not enabled');
    var list = Gmail.Users.Settings.SendAs.list('me').sendAs || [];
    var main = list.filter(function (s) { return s.isPrimary; })[0] || list.filter(function (s) { return s.isDefault; })[0];
    ctx.signature = main && main.signature ? String(main.signature).trim() : '';
    if (!ctx.signature) console.warn('No Gmail signature found: emails keep their text signature.');
  } catch (err) {
    console.warn('Gmail signature not read (' + senderErr_(err) + '): emails keep their text signature.');
  }
  return ctx.signature;
}

/**
 * body (plain text ending "<closing>,\nSelim Boudagga\n<phone>\n<linkedin>") + signature HTML ->
 *   { text: body unchanged, html: body up to the closing line + Gmail-style signature block }.
 * Lines after the closing are dropped from the HTML only when the signature already shows them
 * (name / phone digits / link), so no contact detail is ever lost. No signature or no name line -> { text: body, html: '' }.
 */
function senderSign_(body, sigHtml) {
  if (!sigHtml) return { text: body, html: '' };
  var lines = String(body).replace(/\r\n?/g, '\n').replace(/\s+$/, '').split('\n');
  var at = -1;
  for (var i = lines.length - 1; i >= Math.max(0, lines.length - 6); i--) {
    if (lines[i].trim() === SENDER_FROM_NAME_) { at = i; break; }
  }
  if (at < 0) return { text: body, html: '' };
  var sigText = sigHtml.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').toLowerCase();
  var sigDigits = sigHtml.replace(/\D/g, '');
  var kept = lines.slice(at).filter(function (l) {
    var t = l.trim();
    if (!t) return false;
    if (t === SENDER_FROM_NAME_) return sigText.indexOf('selim') < 0;
    var digits = t.replace(/\D/g, '');
    if (/^\+?[\d\s().-]{8,}$/.test(t)) return sigDigits.indexOf(digits.slice(-8)) < 0; // phone
    var url = t.replace(/^https?:\/\//i, '').replace(/^www\./i, '').replace(/\/+$/, '').toLowerCase();
    return sigHtml.toLowerCase().indexOf(url) < 0; // link (or anything else) shown only if the signature lacks it
  });
  var esc = function (s) { return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); };
  var textHtml = lines.slice(0, at).concat(kept).map(function (l) { return l ? esc(l) : ''; }).join('<br>');
  var html =
    '<div dir="ltr">' + textHtml + '<br clear="all"><div><br></div>' +
    '<span class="gmail_signature_prefix">-- </span><br>' +
    '<div dir="ltr" class="gmail_signature">' + sigHtml + '</div></div>';
  return { text: body, html: html };
}

// ============================================================================================
// Row updates
// ============================================================================================

/** Application -> Sent (critical, then the guard property is removed); job -> Sent and contact: best effort. */
function senderFinalizeSent_(app, job, info, ctx) {
  var sentAt = parseIso_(info.sentAt) || ctx.now;
  senderUpdateApp_(app, {
    send_status: 'Sent',
    sent_at: info.sentAt,
    gmail_thread_id: info.threadId || '',
    gmail_message_id: info.messageId || '',
    // spontaneous applications get no follow-up (Selim's rule)
    followup_due_at: senderStr_(app.channel) === 'spontaneous' ? '' : toTunisIso_(new Date(sentAt.getTime() + ctx.followupMs)),
    error: '',
  });
  SpreadsheetApp.flush();
  ctx.props.deleteProperty(SENDER_PROP_PREFIX_ + senderStr_(app.id));
  if (job) {
    try {
      senderUpdateJob_(job, { status: 'Sent', updated_at: ctx.nowIso });
    } catch (err) {
      console.warn('Job ' + senderStr_(job.id) + ' not marked Sent: ' + senderErr_(err));
    }
  }
  try {
    senderUpsertContact_(app, ctx, info.sentAt);
  } catch (err) {
    console.warn('Contact not saved for ' + senderStr_(app.to_email) + ': ' + senderErr_(err));
  }
}

/** Cancelled + reason. `job` given -> job back to Review (manual fallback) if still Queued. */
function senderCancel_(app, job, ctx, reason) {
  senderUpdateApp_(app, { send_status: 'Cancelled', error: senderClip_(reason) });
  if (job && senderStr_(job.status) === 'Queued') senderUpdateJob_(job, { status: 'Review', updated_at: ctx.nowIso });
  console.log('Cancelled ' + senderStr_(app.company) + ' (' + senderStr_(app.id) + '): ' + reason);
  return 'cancelled';
}

/** Failed + short error; the job (looked up if not given) goes back to Review if still Queued. Never throws. */
function senderFail_(app, ctx, message, job) {
  var j = job || ctx.jobById[senderStr_(app.job_id)] || null;
  try {
    senderUpdateApp_(app, { send_status: 'Failed', error: senderClip_(message) });
    if (j && senderStr_(j.status) === 'Queued') senderUpdateJob_(j, { status: 'Review', updated_at: ctx.nowIso });
  } catch (err) {
    console.error('Could not mark application ' + senderStr_(app.id) + ' Failed: ' + senderErr_(err));
  }
  console.warn('Failed ' + senderStr_(app.company) + ' (' + senderStr_(app.id) + '): ' + message);
  return 'failed';
}

/** Writes the cells and mirrors them in the in-memory row (cooldown / cap checks later in the run see them). */
function senderUpdateApp_(app, cells) {
  var u = {};
  u[senderStr_(app.id)] = cells;
  if (updateById_('applications', u) === 0) throw new Error('application row ' + senderStr_(app.id) + ' not found in the Sheet');
  Object.keys(cells).forEach(function (k) { app[k] = cells[k]; });
}

function senderUpdateJob_(job, cells) {
  var u = {};
  u[senderStr_(job.id)] = cells;
  updateById_('jobs', u);
  Object.keys(cells).forEach(function (k) { job[k] = cells[k]; });
}

/** Adds the recipient to contacts, or updates last_contacted_at of the existing row (same email, any case). */
function senderUpsertContact_(app, ctx, whenIso) {
  var email = senderStr_(app.to_email);
  if (!email) return;
  if (!ctx.contacts) ctx.contacts = readTable_('contacts').rows;
  var lower = email.toLowerCase();
  var existing = null;
  for (var i = 0; i < ctx.contacts.length; i++) {
    if (senderStr_(ctx.contacts[i].email).toLowerCase() === lower) {
      existing = ctx.contacts[i];
      break;
    }
  }
  if (existing) {
    var u = {};
    u[senderStr_(existing.id)] = { last_contacted_at: whenIso };
    updateById_('contacts', u);
    existing.last_contacted_at = whenIso;
    return;
  }
  var row = {
    id: uuid_(),
    company: senderStr_(app.company),
    company_key: senderStr_(app.company_key),
    name: senderStr_(app.to_name),
    email: email,
    role: '',
    origin: 'posting',
    first_job_id: senderStr_(app.job_id),
    last_contacted_at: whenIso,
  };
  appendRows_('contacts', [row]);
  ctx.contacts.push(row);
}

// ============================================================================================
// Checks
// ============================================================================================

/**
 * Emails counted against daily_cap today (Tunis date): Sent/DryRun sent today + follow-ups sent today.
 * Only rows the bot emails (channel = email): applications Selim marks "Applied" himself don't use the budget.
 */
function senderCountToday_(apps, today, channel) {
  var want = channel || 'email';
  var n = 0;
  apps.forEach(function (a) {
    if (senderStr_(a.channel) !== want) return;
    var status = senderStr_(a.send_status);
    var sent = parseIso_(senderStr_(a.sent_at));
    if ((status === 'Sent' || status === 'DryRun') && sent && senderTunisDate_(sent) === today) n++;
    var fu = parseIso_(senderStr_(a.followed_up_at));
    if (fu && senderTunisDate_(fu) === today) n++;
  });
  return n;
}

/**
 * Another application of the same company already sent within company_cooldown_days -> reason, else ''.
 * Sent always counts; DryRun counts only while dry_run is TRUE (the dry run mimics real behaviour).
 * An unreadable sent_at counts as recent (safe side).
 */
function senderCooldown_(app, ctx) {
  var key = senderCompanyKey_(app);
  if (!key) return '';
  var since = ctx.now.getTime() - ctx.cooldownMs;
  for (var i = 0; i < ctx.apps.length; i++) {
    var other = ctx.apps[i];
    if (other === app || senderStr_(other.id) === senderStr_(app.id)) continue;
    var status = senderStr_(other.send_status);
    if (!(status === 'Sent' || (ctx.dryRun && status === 'DryRun'))) continue;
    if (senderCompanyKey_(other) !== key) continue;
    var sent = parseIso_(senderStr_(other.sent_at));
    if (!sent || sent.getTime() >= since) return 'application ' + status + ' ' + (senderStr_(other.sent_at) || '(no date)');
  }
  return '';
}

/**
 * true when Gmail's daily quota is almost used. MailApp.getRemainingDailyQuota() needs the script.send_mail scope,
 * which the manifest does not request (GmailApp sends with mail.google.com): when it throws, the check is skipped
 * (warned once per run). The daily caps (10 + 8) stay far below Gmail's limit, and a send Gmail refuses
 * still marks the row Failed with Gmail's message.
 */
function senderQuotaLow_(ctx) {
  if (ctx.quotaUnavailable) return false;
  try {
    return MailApp.getRemainingDailyQuota() < SENDER_MIN_MAIL_QUOTA_;
  } catch (err) {
    ctx.quotaUnavailable = true;
    console.warn('Mail quota not readable (' + senderErr_(err) + '): check skipped, daily caps still apply.');
    return false;
  }
}

function senderCompanyKey_(row) {
  return (senderStr_(row.company_key) || senderStr_(row.company)).toLowerCase();
}

function senderInBusinessHours_(date, tz, hours, days) {
  var day = Number(Utilities.formatDate(date, tz, 'u'));
  if (days.indexOf(day) < 0) return false;
  var hm = Utilities.formatDate(date, tz, 'HH:mm').split(':');
  var minutes = Number(hm[0]) * 60 + Number(hm[1]);
  return minutes >= hours.start && minutes < hours.end;
}

/** "HH:MM" pair -> minutes; invalid or empty range -> 09:00-17:00 (same rule as nextSendSlot in apply.ts). */
function senderHours_(start, end) {
  var s = senderParseHm_(start);
  var e = senderParseHm_(end);
  if (s === null || e === null || e <= s) return { start: 9 * 60, end: 17 * 60 };
  return { start: s, end: e };
}

function senderParseHm_(s) {
  var m = /^(\d{1,2}):(\d{2})$/.exec(senderStr_(s));
  if (!m) return null;
  var h = Number(m[1]);
  var min = Number(m[2]);
  return h <= 24 && min < 60 && h * 60 + min <= 24 * 60 ? h * 60 + min : null;
}

/** ["Mon", "tue", "Friday"] -> [1, 2, 5]; none valid -> Mon-Fri. */
function senderDays_(list) {
  var days = [];
  (list || []).forEach(function (d) {
    var n = SENDER_DAY_INDEX_[senderStr_(d).slice(0, 3).toLowerCase()];
    if (n && days.indexOf(n) < 0) days.push(n);
  });
  return days.length ? days : [1, 2, 3, 4, 5];
}

/** IANA zone check (Utilities.formatDate silently falls back to GMT on unknown zones). */
function senderValidTz_(tz) {
  var s = senderStr_(tz);
  if (!s) return false;
  if (typeof Intl !== 'undefined' && Intl.DateTimeFormat) {
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: s });
      return true;
    } catch (_) {
      return false;
    }
  }
  return /^(UTC|GMT|[A-Za-z]+(\/[A-Za-z0-9_+\-]+)+)$/.test(s);
}

// ============================================================================================
// Attachments
// ============================================================================================

/** CV (cv_variant, else language) + cover letter PDF when cover_letter_file_id is set. Throws a clear error. */
function senderAttachments_(app, ctx) {
  var lang = senderStr_(app.language) === 'fr' ? 'fr' : 'en';
  var variant = senderStr_(app.cv_variant);
  var cvLang = variant === 'fr' || variant === 'en' ? variant : lang;
  var link = ctx.cvLinks[cvLang];
  if (!link) throw new Error('CV missing: cv_link_' + cvLang + ' is empty in config');
  var blobs = [senderLoadPdf_(link, SENDER_CV_NAMES_[cvLang], 'CV (cv_link_' + cvLang + ')')];
  var cl = senderStr_(app.cover_letter_file_id);
  if (cl) blobs.push(senderLoadPdf_(cl, SENDER_CL_NAMES_[lang], 'cover letter (cover_letter_file_id)'));
  return blobs;
}

/** Drive link or id -> PDF blob renamed `name`. Google Docs files are exported as PDF. */
function senderLoadPdf_(linkOrId, name, label) {
  var id = driveIdFromLink_(linkOrId);
  if (!id) throw new Error(label + ': no Drive file id in "' + senderClip_(senderStr_(linkOrId), 80) + '"');
  var file;
  try {
    file = DriveApp.getFileById(id);
  } catch (err) {
    throw new Error(label + ' unreadable (Drive file ' + id + '): ' + senderErr_(err));
  }
  if (file.isTrashed()) throw new Error(label + ' is in the Drive trash (' + id + ')');
  var blob;
  try {
    blob = file.getMimeType() === 'application/pdf' ? file.getBlob() : file.getAs('application/pdf');
  } catch (err) {
    throw new Error(label + ' is not a PDF and cannot be converted (' + file.getMimeType() + '): ' + senderErr_(err));
  }
  if (!blob || blob.getBytes().length === 0) throw new Error(label + ' is empty (' + id + ')');
  return blob.setName(name);
}

// ============================================================================================
// Small helpers
// ============================================================================================

function senderStr_(v) {
  return String(v === undefined || v === null ? '' : v).trim();
}

/** Date -> "YYYY-MM-DD" in Tunis time. */
function senderTunisDate_(date) {
  return toTunisIso_(date).slice(0, 10);
}

/** Error -> one short line (message only, no stack). */
function senderErr_(err) {
  var msg = err && err.message ? err.message : String(err);
  return senderClip_(String(msg).split('\n')[0]);
}

function senderClip_(s, max) {
  var m = max || SENDER_MAX_ERROR_LEN_;
  s = String(s);
  return s.length > m ? s.slice(0, m - 1) + '…' : s;
}

function senderSkip_(stats, reason) {
  stats.skipped++;
  stats.skipReasons[reason] = (stats.skipReasons[reason] || 0) + 1;
}
