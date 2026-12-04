/**
 * Tracker: replies, bounces, the single follow-up and closing, for applications sent by email.
 * Called by every30Minutes() (Code.gs) right after sendQueued(), already inside the script lock.
 *
 * Tracked: applications with channel 'email', send_status 'Sent' and a gmail_thread_id.
 *   job status Sent / Followed-up  -> replies, bounces, follow-up (Sent only), closing
 *   job status Replied / Interview / Offer / Closed (sent less than TRACKER_LATE_DAYS_ ago)
 *                                  -> replies only (last_reply_at / reply_snippet); a late reply re-opens a Closed job
 *                                     as Replied. Never followed up or closed.
 *
 * Follow-up delivery: Gmail advanced service (Gmail API users.messages.send with threadId + In-Reply-To + References),
 * addressed explicitly To: applications.to_email. GmailMessage.reply()/replyAll() are not used: on Selim's own sent
 * message they address "the sender of this message using the reply-to address", i.e. Selim himself.
 * The manifest must enable the advanced service (userSymbol "Gmail", serviceId "gmail", version "v1").
 */

var TRACKER_LATE_DAYS_ = 45; // keep watching replied / closed threads this long after sent_at (Gmail quota)
var TRACKER_SNIPPET_MAX_ = 300;
var TRACKER_ACTIVE_ = ['Sent', 'Followed-up'];
var TRACKER_REPLY_ONLY_ = ['Replied', 'Interview', 'Offer', 'Closed'];

/** Follow-up text: templates/followup.{en,fr}.md, VERBATIM (draft awaiting Selim's approval). Do not edit here only. */
var TRACKER_FOLLOWUP_ = {
  en: {
    subject: 'Re: Application for the {{job_title}} position – Selim Boudagga',
    body:
      '{{greeting}}\n' +
      '\n' +
      'I am following up on my application for the {{job_title}} position at {{company}}, sent on {{sent_date}}. I remain available to discuss it at your convenience.\n' +
      '\n' +
      'Thank you for your time.\n' +
      '\n' +
      'Kind regards,\n' +
      'Selim Boudagga\n' +
      '{{phone}}\n',
  },
  fr: {
    subject: 'Re: Candidature au poste de {{job_title}} – Selim Boudagga',
    body:
      '{{greeting}}\n' +
      '\n' +
      'Je me permets de revenir vers vous au sujet de ma candidature au poste de {{job_title}} chez {{company}}, envoyée le {{sent_date}}. Je reste à votre disposition pour en échanger.\n' +
      '\n' +
      'Je vous remercie pour votre attention.\n' +
      '\n' +
      'Bien cordialement,\n' +
      'Selim Boudagga\n' +
      '{{phone}}\n',
  },
};

var TRACKER_MONTHS_EN_ = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
var TRACKER_GREETING_RE_ = { en: /^Dear \S.*,$/, fr: /^(?:Madame|Monsieur)\b.*,$/ };
var TRACKER_BOUNCE_FROM_RE_ = /mailer-daemon|postmaster/i;
var TRACKER_BOUNCE_SUBJECT_RE_ = /delivery status notification|undeliverable|undelivered mail|mail delivery failed|[ée]chec de la remise|non remis/i;
var TRACKER_AUTO_SUBJECT_RE_ = /^(automatic reply|auto(matic)?[- ]?reply|out of (the )?office|r[ée]ponse automatique|absence du bureau|absent du bureau)\b/i;

function trackApplications() {
  var now = new Date();
  var cfg = getConfig_();
  var tz = cfg.string('timezone', 'Africa/Tunis');
  var dryRun = cfg.bool('dry_run', true); // unreadable value: safe side
  var stats = { tracked: 0, replies: 0, bounces: 0, followups: 0, dryRun: 0, outsideHours: 0, capped: 0, closed: 0, autoIgnored: 0, errors: 0 };

  var appsTable = readTable_('applications');
  var jobsTable = readTable_('jobs');
  var jobsById = {};
  jobsTable.rows.forEach(function (j) { jobsById[String(j.id).trim()] = j; });

  var ctx = {
    now: now,
    cfg: cfg,
    tz: tz,
    dryRun: dryRun,
    mine: trackerMyAddresses_(cfg),
    budgetUsed: trackerSentToday_(appsTable.rows, now),
    dailyCap: cfg.number('daily_cap', 8),
    stats: stats,
  };

  appsTable.rows.forEach(function (app) {
    if (String(app.channel).trim() === 'spontaneous') {
      if (String(app.send_status).trim() !== 'Sent' || !String(app.gmail_thread_id).trim()) return;
      var sentSp = parseIso_(app.sent_at);
      if (!sentSp || now.getTime() - sentSp.getTime() > TRACKER_LATE_DAYS_ * 86400000) return;
      stats.tracked++;
      try {
        trackerSpontaneous_(app, ctx);
      } catch (err) {
        stats.errors++;
        console.error('trackApplications: spontaneous ' + app.id + ' (' + app.company + '): ' + trackerErr_(err));
      }
      return;
    }
    if (String(app.channel).trim() !== 'email' || String(app.send_status).trim() !== 'Sent' || !String(app.gmail_thread_id).trim()) return;
    var job = jobsById[String(app.job_id).trim()];
    if (!job) return;
    var status = String(job.status).trim();
    var active = TRACKER_ACTIVE_.indexOf(status) >= 0;
    if (!active) {
      if (TRACKER_REPLY_ONLY_.indexOf(status) < 0) return;
      var sent = parseIso_(app.sent_at);
      if (!sent || now.getTime() - sent.getTime() > TRACKER_LATE_DAYS_ * 86400000) return;
    }
    stats.tracked++;
    try {
      trackerOne_(app, job, active, ctx);
    } catch (err) {
      stats.errors++;
      console.error('trackApplications: application ' + app.id + ' (' + app.company + '): ' + trackerErr_(err));
    }
  });

  console.log(
    'trackApplications: tracked ' + stats.tracked + ', replies ' + stats.replies + ', bounces ' + stats.bounces +
      ', follow-ups sent ' + stats.followups + ', follow-ups skipped (dry run ' + stats.dryRun + ', outside hours ' + stats.outsideHours +
      ', daily cap ' + stats.capped + '), closed ' + stats.closed + ', auto-replies ignored ' + stats.autoIgnored + ', errors ' + stats.errors +
      ' (daily budget used ' + ctx.budgetUsed + '/' + ctx.dailyCap + ')'
  );
  return stats;
}

/**
 * Spontaneous application (no job, no follow-up, never closed): records the latest human reply, or marks it Failed
 * when the address bounced. Throws on unexpected errors (caught by the loop).
 */
function trackerSpontaneous_(app, ctx) {
  var sentAt = parseIso_(app.sent_at);
  var thread = GmailApp.getThreadById(String(app.gmail_thread_id).trim());
  if (!thread) throw new Error('Gmail thread ' + app.gmail_thread_id + ' not found');
  var known = Math.max(sentAt.getTime(), trackerTime_(app.last_reply_at));
  if (thread.getLastMessageDate().getTime() <= known + 1000) return; // nothing new
  var scan = trackerScan_(thread, sentAt, ctx.mine);
  ctx.stats.autoIgnored += scan.autoReplies;
  if (scan.replies.length) {
    var last = scan.replies[scan.replies.length - 1];
    var lastIso = toTunisIso_(last.getDate());
    if (lastIso !== String(app.last_reply_at).trim()) {
      updateById_('applications', trackerUpd_(app.id, { last_reply_at: lastIso, reply_snippet: trackerSnippet_(last.getPlainBody()) }));
      ctx.stats.replies++;
    }
    return;
  }
  if (scan.bounces.length && !String(app.last_reply_at).trim()) {
    updateById_('applications', trackerUpd_(app.id, { send_status: 'Failed', error: 'bounced: ' + trackerBounceReason_(scan.bounces[scan.bounces.length - 1]) }));
    ctx.stats.bounces++;
  }
}

/** One application. Throws on unexpected errors (caught by the loop). */
function trackerOne_(app, job, active, ctx) {
  var now = ctx.now;
  var nowIso = toTunisIso_(now);
  var status = String(job.status).trim();
  var sentAt = parseIso_(app.sent_at);
  if (!sentAt) throw new Error('sent_at is empty or unreadable');
  var thread = GmailApp.getThreadById(String(app.gmail_thread_id).trim());
  if (!thread) throw new Error('Gmail thread ' + app.gmail_thread_id + ' not found');

  // Fast path for reply-only rows: nothing new in the thread since the last thing we recorded.
  if (!active) {
    var known = Math.max(sentAt.getTime(), trackerTime_(app.last_reply_at), trackerTime_(app.followed_up_at));
    if (thread.getLastMessageDate().getTime() <= known + 1000) return;
  }

  var scan = trackerScan_(thread, sentAt, ctx.mine);
  ctx.stats.autoIgnored += scan.autoReplies;

  // 1a. Replies (a human reply wins over a bounce in the same thread)
  if (scan.replies.length) {
    var last = scan.replies[scan.replies.length - 1];
    var lastIso = toTunisIso_(last.getDate());
    if (lastIso !== String(app.last_reply_at).trim()) {
      updateById_('applications', trackerUpd_(app.id, { last_reply_at: lastIso, reply_snippet: trackerSnippet_(last.getPlainBody()) }));
      ctx.stats.replies++;
    }
    if (status === 'Sent' || status === 'Followed-up' || status === 'Closed') {
      updateById_('jobs', trackerUpd_(job.id, { status: 'Replied', updated_at: nowIso }));
    }
    return;
  }
  if (!active) return;
  if (String(app.last_reply_at).trim()) return; // reply recorded earlier (message deleted since?): never follow up / close

  // 1b. Bounce
  if (scan.bounces.length) {
    var b = scan.bounces[scan.bounces.length - 1];
    updateById_('applications', trackerUpd_(app.id, { send_status: 'Failed', error: 'bounced: ' + trackerBounceReason_(b) }));
    updateById_('jobs', trackerUpd_(job.id, { status: 'Review', updated_at: nowIso }));
    ctx.stats.bounces++;
    return;
  }

  // 3. Close (checked before the follow-up: never follow up and close in the same run)
  var closeAt = sentAt.getTime() + ctx.cfg.number('close_after_days', 14) * 86400000;
  if (now.getTime() >= closeAt) {
    if (!String(app.closed_at).trim()) updateById_('applications', trackerUpd_(app.id, { closed_at: nowIso }));
    updateById_('jobs', trackerUpd_(job.id, { status: 'Closed', updated_at: nowIso }));
    ctx.stats.closed++;
    return;
  }

  // 2. Follow-up
  if (status !== 'Sent' || String(app.followed_up_at).trim()) return;
  if (scan.mineLater.length) {
    // A follow-up is already in the thread (e.g. the Sheet write failed after sending): record it, never send twice.
    var f = scan.mineLater[scan.mineLater.length - 1];
    updateById_('applications', trackerUpd_(app.id, { followed_up_at: toTunisIso_(f.getDate()) }));
    updateById_('jobs', trackerUpd_(job.id, { status: 'Followed-up', updated_at: nowIso }));
    console.warn('trackApplications: follow-up already in thread for ' + app.id + ', recorded (not sent again)');
    return;
  }
  var due = parseIso_(app.followup_due_at);
  var dueMs = due ? due.getTime() : sentAt.getTime() + ctx.cfg.number('followup_after_days', 7) * 86400000;
  if (now.getTime() < dueMs) return;

  var lang = String(app.language).trim() === 'fr' ? 'fr' : 'en';
  var msg = trackerFollowupText_(app, job, lang, ctx);
  if (ctx.dryRun) {
    ctx.stats.dryRun++;
    console.log('trackApplications: DRY RUN, follow-up not sent to ' + app.to_email + ' (' + app.company + '): ' + msg.subject);
    return;
  }
  var zone = trackerZone_(job.company_timezone, ctx.tz);
  if (!trackerInBusinessHours_(now, zone, ctx.cfg)) {
    ctx.stats.outsideHours++;
    return;
  }
  if (ctx.budgetUsed >= ctx.dailyCap) {
    ctx.stats.capped++;
    return;
  }

  var original = trackerOriginal_(app, thread, ctx.mine);
  var res = trackerSendInThread_(original, String(app.to_email).trim(), msg.subject, msg.body, String(app.gmail_thread_id).trim());
  ctx.budgetUsed++;
  ctx.stats.followups++;
  if (res.threadId && res.threadId !== String(app.gmail_thread_id).trim()) {
    console.warn('trackApplications: follow-up for ' + app.id + ' landed in thread ' + res.threadId + ' instead of ' + app.gmail_thread_id);
  }
  var sentIso = toTunisIso_(new Date());
  updateById_('applications', trackerUpd_(app.id, { followed_up_at: sentIso }));
  updateById_('jobs', trackerUpd_(job.id, { status: 'Followed-up', updated_at: sentIso }));
}

// ---------------------------------------------------------------------------------------------- thread scan

/**
 * Messages dated after sent_at, oldest first: replies (not Selim, not a bounce, not an auto-reply),
 * bounces, and Selim's own later messages (> 60 s after sent_at, i.e. a follow-up).
 */
function trackerScan_(thread, sentAt, mine) {
  var out = { replies: [], bounces: [], mineLater: [], autoReplies: 0 };
  thread.getMessages().forEach(function (m) {
    if (m.isDraft && m.isDraft()) return;
    var t = m.getDate().getTime();
    if (t <= sentAt.getTime()) return;
    var from = trackerAddress_(m.getFrom());
    var subject = String(m.getSubject() || '');
    if (mine[from]) {
      if (t > sentAt.getTime() + 60000) out.mineLater.push(m);
      return;
    }
    if (TRACKER_BOUNCE_FROM_RE_.test(from) || TRACKER_BOUNCE_SUBJECT_RE_.test(subject)) out.bounces.push(m);
    else if (trackerIsAutoReply_(m, subject)) out.autoReplies++;
    else out.replies.push(m);
  });
  return out;
}

/** Out-of-office / "we received your application" robots (RFC 3834 Auto-Submitted) are not replies. */
function trackerIsAutoReply_(m, subject) {
  if (TRACKER_AUTO_SUBJECT_RE_.test(subject.replace(/^\s*(re|tr|fw|fwd)\s*:\s*/i, ''))) return true;
  var auto = '';
  try { auto = String(m.getHeader('Auto-Submitted') || '').trim().toLowerCase(); } catch (_) { auto = ''; }
  return auto !== '' && auto !== 'no';
}

/** Selim's addresses (lowercase): active user, Gmail aliases, config contact_email. */
function trackerMyAddresses_(cfg) {
  var set = {};
  var add = function (a) { a = trackerAddress_(a); if (a) set[a] = true; };
  add(Session.getActiveUser().getEmail());
  try { add(Session.getEffectiveUser().getEmail()); } catch (_) {}
  try { GmailApp.getAliases().forEach(add); } catch (_) {}
  add(cfg.string('contact_email', ''));
  return set;
}

/** "Name <a@b.c>" -> "a@b.c" (lowercase). */
function trackerAddress_(s) {
  s = String(s || '');
  var m = /<([^<>]+)>/.exec(s);
  return (m ? m[1] : s).trim().replace(/^mailto:/i, '').toLowerCase();
}

/** Plain text of a reply: quoted history cut, whitespace collapsed, first 300 chars. */
function trackerSnippet_(text) {
  var lines = String(text || '').replace(/\r\n?/g, '\n').split('\n');
  var kept = [];
  for (var i = 0; i < lines.length; i++) {
    var l = lines[i];
    if (/^\s*>/.test(l)) break;
    if (/^\s*On .{3,200} wrote:\s*$/.test(l) || /^\s*Le .{3,200} a [ée]crit\s?:\s*$/.test(l)) break;
    if (/^\s*-{2,}\s*(Original Message|Message d'origine)\s*-{2,}/i.test(l)) break;
    if (/^\s*(From|De)\s*:\s.+/.test(l) && kept.join('').trim()) break;
    kept.push(l);
  }
  var s = kept.join(' ').replace(/\s+/g, ' ').trim();
  if (!s) s = String(text || '').replace(/\s+/g, ' ').trim();
  return s.slice(0, TRACKER_SNIPPET_MAX_);
}

/** Short bounce reason from the notification body, else its subject. */
function trackerBounceReason_(m) {
  var body = String(m.getPlainBody() || '');
  var lines = body.split(/\r?\n/).map(function (l) { return l.trim(); }).filter(String);
  var re = /address not found|couldn't be delivered|could not be delivered|wasn't delivered|does not exist|doesn't exist|user unknown|no such user|mailbox (is )?(full|unavailable)|recipient (address )?rejected|introuvable|n'existe pas|\b5\.\d\.\d+\b|\b55\d\b/i;
  var hit = '';
  for (var i = 0; i < lines.length && !hit; i++) if (re.test(lines[i])) hit = lines[i];
  return (hit || String(m.getSubject() || 'delivery failed')).replace(/\s+/g, ' ').slice(0, 150);
}

// ---------------------------------------------------------------------------------------------- follow-up

/** Fills the verbatim template. Throws if the greeting is unusable or a placeholder is left. */
function trackerFollowupText_(app, job, lang, ctx) {
  var tpl = TRACKER_FOLLOWUP_[lang];
  var greeting = String(job.greeting || '').replace(/\s+/g, ' ').trim();
  if (!TRACKER_GREETING_RE_[lang].test(greeting)) throw new Error('job greeting "' + greeting + '" is not a ' + lang.toUpperCase() + ' greeting: follow-up not sent');
  var vars = {
    greeting: greeting,
    job_title: String(app.job_title || '').replace(/\s+/g, ' ').trim(),
    company: String(app.company || '').replace(/\s+/g, ' ').trim(),
    sent_date: trackerSentDate_(parseIso_(app.sent_at), lang, ctx.tz),
    phone: ctx.cfg.string('contact_phone', ''),
  };
  Object.keys(vars).forEach(function (k) { if (!vars[k]) throw new Error('follow-up field ' + k + ' is empty'); });
  var fill = function (s) { return s.replace(/\{\{(\w+)\}\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m; }); };
  var subject = fill(tpl.subject);
  var body = fill(tpl.body);
  if (/\{\{|\}\}/.test(subject + body)) throw new Error('unfilled placeholder in follow-up');
  // Threading needs the same subject: if the original subject differs from the template, reply to the original's.
  var orig = String(app.subject || '').trim();
  if (orig && subject !== 'Re: ' + orig) subject = 'Re: ' + orig;
  return { subject: subject, body: body };
}

/** FR "dd/MM/yyyy", EN "d MMMM yyyy" (month names built here: formatDate month names depend on the locale). */
function trackerSentDate_(d, lang, tz) {
  if (!d) return '';
  if (lang === 'fr') return Utilities.formatDate(d, tz, 'dd/MM/yyyy');
  return Utilities.formatDate(d, tz, 'd') + ' ' + TRACKER_MONTHS_EN_[Number(Utilities.formatDate(d, tz, 'M')) - 1] + ' ' + Utilities.formatDate(d, tz, 'yyyy');
}

/** The application email in the thread: by gmail_message_id, else the first message Selim sent in it. */
function trackerOriginal_(app, thread, mine) {
  var id = String(app.gmail_message_id || '').trim();
  if (id) {
    try {
      var m = GmailApp.getMessageById(id);
      if (m) return m;
    } catch (_) {}
  }
  var msgs = thread.getMessages();
  for (var i = 0; i < msgs.length; i++) if (mine[trackerAddress_(msgs[i].getFrom())]) return msgs[i];
  throw new Error('original message not found in thread ' + app.gmail_thread_id);
}

/**
 * Sends a plain-text reply inside the thread, To: the original recipient (not Selim), via the Gmail API
 * (advanced service): threadId + In-Reply-To + References + matching Subject keep it in the thread on both sides.
 */
function trackerSendInThread_(original, to, subject, body, threadId) {
  if (typeof Gmail === 'undefined' || !Gmail.Users || !Gmail.Users.Messages) {
    throw new Error('Gmail advanced service not enabled (appsscript.json dependencies.enabledAdvancedServices: Gmail v1): follow-up not sent');
  }
  if (!/^[^\s@<>()[\],;:"]+@[^\s@<>()[\],;:"]+\.[^\s@<>()[\],;:"]+$/.test(to)) throw new Error('to_email "' + to + '" is not a valid address');
  var msgId = trackerHeader_(original, 'Message-ID') || trackerHeader_(original, 'Message-Id');
  if (!msgId) throw new Error('original Message-ID header not found');
  var refs = trackerHeader_(original, 'References');
  var mime = [
    'From: ' + trackerFromHeader_(original.getFrom()),
    'To: ' + to,
    'Subject: ' + trackerEncodeWord_(subject),
    'In-Reply-To: ' + msgId,
    'References: ' + (refs ? refs + ' ' : '') + msgId,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    Utilities.base64Encode(body.replace(/\r?\n/g, '\r\n'), Utilities.Charset.UTF_8).replace(/(.{76})/g, '$1\r\n'),
  ].join('\r\n');
  var res = Gmail.Users.Messages.send({ raw: Utilities.base64EncodeWebSafe(mime), threadId: threadId }, 'me');
  return { id: res && res.id, threadId: res && res.threadId };
}

function trackerHeader_(m, name) {
  try {
    return String(m.getHeader(name) || '').replace(/[\r\n]+/g, ' ').trim();
  } catch (_) {
    return '';
  }
}

/** Header-safe "Name <addr>" (RFC 2047 encoded name when not ASCII). */
function trackerFromHeader_(from) {
  var addr = trackerAddress_(from);
  var name = String(from || '').replace(/<[^<>]*>/, '').replace(/[\r\n"]+/g, ' ').trim();
  if (!name || name.toLowerCase() === addr) return addr;
  return (/^[\x20-\x7e]*$/.test(name) ? '"' + name + '"' : trackerEncodeWord_(name)) + ' <' + addr + '>';
}

/** RFC 2047 encoded words (UTF-8, base64) when the text is not plain ASCII; split in short chunks. */
function trackerEncodeWord_(s) {
  s = String(s).replace(/[\r\n]+/g, ' ');
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  var chars = Array.from(s);
  var parts = [];
  for (var i = 0; i < chars.length; i += 20) {
    parts.push('=?UTF-8?B?' + Utilities.base64Encode(chars.slice(i, i + 20).join(''), Utilities.Charset.UTF_8) + '?=');
  }
  return parts.join('\r\n ');
}

// ---------------------------------------------------------------------------------------------- budget, hours

/**
 * Emails counted against daily_cap today (Tunis date): applications Sent/DryRun with sent_at today
 * + follow-ups with followed_up_at today. Same rule and same day boundary as sendQueued (Sender.gs).
 */
function trackerSentToday_(rows, now) {
  var today = toTunisIso_(now).slice(0, 10);
  var isToday = function (iso) { var d = parseIso_(iso); return !!d && toTunisIso_(d).slice(0, 10) === today; };
  var n = 0;
  rows.forEach(function (a) {
    if (String(a.channel).trim() !== 'email') return; // manual applications don't use the bot's budget
    var st = String(a.send_status).trim();
    if ((st === 'Sent' || st === 'DryRun') && isToday(a.sent_at)) n++;
    if (isToday(a.followed_up_at)) n++;
  });
  return n;
}

/** Company time zone if it looks like an IANA id, else the config one. */
function trackerZone_(companyTz, fallback) {
  var z = String(companyTz || '').trim();
  return /^(UTC|GMT|[A-Za-z]+(\/[A-Za-z0-9_+\-]+)+)$/.test(z) ? z : fallback || 'Africa/Tunis';
}

/** business_days (Mon..Sun) and [business_hours_start, business_hours_end) in zone. Invalid config -> Mon-Fri 09-17. */
function trackerInBusinessHours_(now, zone, cfg) {
  var hm = function (s) {
    var m = /^(\d{1,2}):(\d{2})$/.exec(String(s || '').trim());
    return m && Number(m[1]) <= 24 && Number(m[2]) < 60 ? Number(m[1]) * 60 + Number(m[2]) : null;
  };
  var start = hm(cfg.string('business_hours_start', '09:00'));
  var end = hm(cfg.string('business_hours_end', '17:00'));
  if (start === null || end === null || end <= start) { start = 540; end = 1020; }
  var idx = { mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7 };
  var days = cfg.list('business_days', []).map(function (d) { return idx[d.slice(0, 3).toLowerCase()]; }).filter(Boolean);
  if (!days.length) days = [1, 2, 3, 4, 5];
  var dow = Number(Utilities.formatDate(now, zone, 'u')); // 1 = Monday … 7 = Sunday
  var minutes = Number(Utilities.formatDate(now, zone, 'H')) * 60 + Number(Utilities.formatDate(now, zone, 'm'));
  return days.indexOf(dow) >= 0 && minutes >= start && minutes < end;
}

// ---------------------------------------------------------------------------------------------- small helpers

function trackerUpd_(id, cells) {
  var o = {};
  o[String(id).trim()] = cells;
  return o;
}

function trackerTime_(iso) {
  var d = parseIso_(iso);
  return d ? d.getTime() : 0;
}

function trackerErr_(err) {
  return err && err.message ? err.message : String(err);
}
