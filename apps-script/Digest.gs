/**
 * Daily digest: ONE email to Selim (sent from and to his own Gmail) at digest_hour, built only from the Sheet.
 * Called by dailyDigest() (Code.gs). Read-only on the Sheet. previewDigest() logs it without sending.
 * The digest is for Selim only: style_rules.json (banned phrases, checks) does not apply.
 */

var DIGEST_TOP_REVIEW_ = 5;
var DIGEST_MAX_KITS_ = 15;
var DIGEST_DRY_RUN_LINE_ = 'Dry run is ON: no email is sent. Switch config dry_run to FALSE when ready.';

function sendDigest() {
  var d = digestBuild_(new Date());
  GmailApp.sendEmail(digestRecipient_(), d.subject, d.text, { htmlBody: d.html, name: 'JobHunter' });
  console.log('sendDigest: sent "' + d.subject + '"');
  return d;
}

/** Manual helper: logs the subject and the plain-text version, sends nothing. */
function previewDigest() {
  var d = digestBuild_(new Date());
  Logger.log('Subject: ' + d.subject + '\n\n' + d.text);
  return d;
}

function digestRecipient_() {
  var me = Session.getActiveUser().getEmail() || Session.getEffectiveUser().getEmail();
  if (!me) throw new Error('sendDigest: cannot read the account email (Session)');
  return me;
}

// ---------------------------------------------------------------------------------------------- data

/** Returns { subject, text, html, empty, data }. */
function digestBuild_(now) {
  var cfg = getConfig_();
  var tz = cfg.string('timezone', 'Africa/Tunis');
  var since = now.getTime() - 24 * 3600000;
  var today = Utilities.formatDate(now, tz, 'yyyy-MM-dd');
  var isToday = function (iso) { var x = parseIso_(iso); return !!x && Utilities.formatDate(x, tz, 'yyyy-MM-dd') === today; };
  var inLast24h = function (iso) { var x = parseIso_(iso); return !!x && x.getTime() >= since && x.getTime() <= now.getTime() + 60000; };
  var str = function (v) { return String(v === null || v === undefined ? '' : v).trim(); };
  var num = function (v) { var n = Number(str(v)); return str(v) !== '' && isFinite(n) ? n : -1; };

  var apps = readTable_('applications').rows;
  var jobs = readTable_('jobs').rows;
  var health = readTable_('source_health').rows;
  var jobsById = {};
  jobs.forEach(function (j) { jobsById[str(j.id)] = j; });
  var appByJob = {};
  apps.forEach(function (a) { if (!appByJob[str(a.job_id)]) appByJob[str(a.job_id)] = a; });

  var kitItem = function (a, j) {
    return {
      score: num(j ? j.score : ''),
      title: str(a ? a.job_title : '') || str(j ? j.title : ''),
      company: str(a ? a.company : '') || str(j ? j.company : ''),
      where: digestWhere_(j),
      applyUrl: str(a ? a.apply_url : '') || str(j ? j.url : ''),
      pdfUrl: a && str(a.cover_letter_file_id) ? 'https://drive.google.com/file/d/' + encodeURIComponent(str(a.cover_letter_file_id)) + '/view' : '',
      note: a ? digestKitNote_(a, tz) : '',
    };
  };

  // New apply kits (last 24 h)
  var kits = [];
  var kitJobIds = {};
  apps.forEach(function (a) {
    var ch = str(a.channel);
    if ((ch !== 'manual' && ch !== 'email') || !inLast24h(a.queued_at)) return;
    var j = jobsById[str(a.job_id)];
    kits.push(kitItem(a, j));
    kitJobIds[str(a.job_id)] = true;
  });
  kits.sort(function (x, y) { return y.score - x.score; });

  // Still waiting for Selim
  var review = jobs.filter(function (j) { return str(j.status) === 'Review'; });
  var topReview = review
    .filter(function (j) { return !kitJobIds[str(j.id)]; })
    .sort(function (x, y) { return num(y.score) - num(x.score); })
    .slice(0, DIGEST_TOP_REVIEW_)
    .map(function (j) { return kitItem(appByJob[str(j.id)], j); });

  // Activity today
  var act = { sent: [], dryRun: [], followups: [], replies: [], failures: [], closed: [] };
  apps.forEach(function (a) {
    var st = str(a.send_status);
    var j = jobsById[str(a.job_id)];
    var label = { title: str(a.job_title) || str(j ? j.title : ''), company: str(a.company) };
    if (st === 'Sent' && isToday(a.sent_at)) act.sent.push(label);
    if (st === 'DryRun' && isToday(a.sent_at)) act.dryRun.push(label);
    if (isToday(a.followed_up_at)) act.followups.push(label);
    if (isToday(a.last_reply_at)) act.replies.push({ title: label.title, company: label.company, snippet: str(a.reply_snippet), at: digestTime_(a.last_reply_at, tz) });
    if (st === 'Failed' && (isToday(a.sent_at) || isToday(a.send_after) || isToday(a.queued_at) || (j && isToday(j.updated_at)))) {
      act.failures.push({ title: label.title, company: label.company, error: str(a.error) || 'failed' });
    }
    if (isToday(a.closed_at)) act.closed.push(label);
  });

  // Pipeline health: last run + jobs collected in the last 24 h
  var lastRunAt = 0;
  var lastRunId = '';
  health.forEach(function (h) {
    var t = parseIso_(h.run_at);
    if (t && t.getTime() > lastRunAt) { lastRunAt = t.getTime(); lastRunId = str(h.run_id); }
  });
  var problems = [];
  var runIds = {};
  health.forEach(function (h) {
    if (inLast24h(h.run_at)) runIds[str(h.run_id)] = true;
    var t = parseIso_(h.run_at);
    var same = lastRunId ? str(h.run_id) === lastRunId : t && t.getTime() === lastRunAt;
    if (!lastRunAt || !same) return;
    var alert = h.alert === true || str(h.alert).toUpperCase() === 'TRUE';
    var err = str(h.error).replace(/\s+/g, ' ');
    if (err) problems.push(str(h.source) + ': ' + err.slice(0, 160));
    else if (alert) problems.push(str(h.source) + ': 0 postings ' + (str(h.zero_streak) || 'several') + ' runs in a row');
  });
  var runs = Object.keys(runIds).length;
  if (!lastRunAt || now.getTime() - lastRunAt > 24 * 3600000) {
    problems.unshift('No pipeline run in the last 24 h' + (lastRunAt ? ' (last: ' + digestTime_(toTunisIso_(new Date(lastRunAt)), tz, true) + ')' : '') + ': check GitHub Actions.');
  }
  var collected = 0;
  var passed = 0;
  jobs.forEach(function (j) {
    if (!inLast24h(j.created_at)) return;
    collected++;
    if (str(j.status) !== 'Filtered') passed++;
  });

  var data = {
    dateLabel: Utilities.formatDate(now, tz, 'dd/MM'),
    dryRun: cfg.bool('dry_run', true),
    kits: kits,
    reviewCount: review.length,
    topReview: topReview,
    act: act,
    problems: problems,
    runs: runs,
    collected: collected,
    passed: passed,
    lastRun: lastRunAt ? digestTime_(toTunisIso_(new Date(lastRunAt)), tz, true) : '',
  };
  var empty =
    !kits.length && !review.length && !problems.length &&
    !act.sent.length && !act.dryRun.length && !act.followups.length && !act.replies.length && !act.failures.length && !act.closed.length;
  data.empty = empty;
  return { subject: digestSubject_(data), text: digestText_(data), html: digestHtml_(data), empty: empty, data: data };
}

function digestWhere_(j) {
  if (!j) return '';
  var mode = String(j.work_mode || '').trim();
  var city = String(j.city || '').trim();
  return [mode, city].filter(String).join(' · ');
}

function digestKitNote_(a, tz) {
  var ch = String(a.channel).trim();
  var st = String(a.send_status).trim();
  if (ch !== 'email') return 'apply yourself';
  if (st === 'Pending') return 'auto-email queued' + (a.send_after ? ' for ' + digestTime_(a.send_after, tz, true) : '');
  if (st === 'DryRun') return 'dry run: email not sent, apply yourself or wait for dry_run FALSE';
  if (st === 'Failed') return 'auto-email failed' + (a.error ? ' (' + String(a.error).replace(/\s+/g, ' ').trim().slice(0, 120) + ')' : '') + ': apply yourself';
  if (st === 'Cancelled') return 'auto-email cancelled: apply yourself';
  return 'email ' + (st || 'queued');
}

/** "14:20" (or "01/12 14:20" with withDay) in the config time zone. */
function digestTime_(iso, tz, withDay) {
  var d = parseIso_(iso);
  if (!d) return '';
  return Utilities.formatDate(d, tz, withDay ? 'dd/MM HH:mm' : 'HH:mm');
}

function digestPlural_(n, one, many) {
  return n + ' ' + (n === 1 ? one : many);
}

// ---------------------------------------------------------------------------------------------- output

function digestSubject_(d) {
  var parts = [];
  if (d.kits.length) parts.push(digestPlural_(d.kits.length, 'new kit', 'new kits'));
  if (d.act.replies.length) parts.push(digestPlural_(d.act.replies.length, 'reply', 'replies'));
  if (d.act.sent.length) parts.push(digestPlural_(d.act.sent.length, 'sent', 'sent'));
  if (d.act.failures.length) parts.push(digestPlural_(d.act.failures.length, 'failure', 'failures'));
  if (d.problems.length) parts.push(digestPlural_(d.problems.length, 'source alert', 'source alerts'));
  if (!parts.length) parts.push(d.empty ? 'nothing new' : digestPlural_(d.reviewCount, 'job', 'jobs') + ' in Review');
  return 'JobHunter · ' + parts.join(' · ') + ' · ' + d.dateLabel;
}

/** Section model shared by the text and HTML outputs: [{ title, lines: [{ text, links: [{label,url}], sub }] }]. */
function digestSections_(d) {
  var sections = [];
  var kitLine = function (k) {
    var head = (k.score >= 0 ? k.score + ' · ' : '') + k.title + ' · ' + k.company + (k.where ? ' · ' + k.where : '');
    var links = [];
    if (k.applyUrl) links.push({ label: 'Apply', url: k.applyUrl });
    if (k.pdfUrl) links.push({ label: 'Cover letter PDF', url: k.pdfUrl });
    return { text: head, links: links, sub: k.note };
  };
  if (d.kits.length) {
    var shown = d.kits.slice(0, DIGEST_MAX_KITS_).map(kitLine);
    if (d.kits.length > DIGEST_MAX_KITS_) shown.push({ text: '+ ' + (d.kits.length - DIGEST_MAX_KITS_) + ' more in the Sheet' });
    sections.push({ title: 'New apply kits (last 24 h): ' + d.kits.length, lines: shown });
  }
  var a = d.act;
  var lab = function (x) { return x.title + ' · ' + x.company; };
  var today = [];
  if (a.replies.length) a.replies.forEach(function (r) { today.push({ text: 'Reply' + (r.at ? ' ' + r.at : '') + ': ' + lab(r), sub: r.snippet ? '"' + r.snippet + '"' : '', strong: true }); });
  if (a.sent.length) today.push({ text: 'Emails sent: ' + a.sent.length, sub: a.sent.map(lab).join(' / ') });
  if (a.dryRun.length) today.push({ text: 'Dry run (not sent): ' + a.dryRun.length, sub: a.dryRun.map(lab).join(' / ') });
  if (a.followups.length) today.push({ text: 'Follow-ups sent: ' + a.followups.length, sub: a.followups.map(lab).join(' / ') });
  a.failures.forEach(function (f) { today.push({ text: 'Failed: ' + lab(f), sub: f.error }); });
  if (a.closed.length) today.push({ text: 'Closed (no reply): ' + a.closed.length, sub: a.closed.map(lab).join(' / ') });
  if (today.length) sections.push({ title: 'Today', lines: today });
  if (d.reviewCount) {
    sections.push({
      title: 'Still waiting for you: ' + digestPlural_(d.reviewCount, 'job', 'jobs') + ' in Review',
      lines: d.topReview.length ? d.topReview.map(kitLine) : [{ text: 'All of them are in the new kits above.' }],
    });
  }
  if (d.problems.length) {
    sections.push({
      title: 'Pipeline health',
      lines: d.problems.map(function (p) { return { text: p }; }).concat([{ text: digestCollectedLine_(d) }]),
    });
  }
  return sections;
}

function digestCollectedLine_(d) {
  return 'Last 24 h: ' + digestPlural_(d.runs, 'run', 'runs') + ', ' + digestPlural_(d.collected, 'new job', 'new jobs') + ' collected (' + d.passed + ' passed the filter).';
}

function digestText_(d) {
  var out = [];
  if (d.empty) {
    out.push('Nothing new today: no new kit, no email, no reply.');
    out.push(digestCollectedLine_(d) + ' All sources OK.');
  } else {
    digestSections_(d).forEach(function (s) {
      out.push(s.title.toUpperCase());
      s.lines.forEach(function (l) {
        out.push('- ' + l.text);
        if (l.sub) out.push('  ' + l.sub);
        (l.links || []).forEach(function (k) { out.push('  ' + k.label + ': ' + k.url); });
      });
      out.push('');
    });
    if (!d.problems.length) out.push(digestCollectedLine_(d) + ' All sources OK.');
  }
  if (d.dryRun) out.push(DIGEST_DRY_RUN_LINE_);
  return out.join('\n').replace(/\n+$/, '') + '\n';
}

function digestHtml_(d) {
  var e = digestEsc_;
  var p = 'margin:0 0 6px 0;';
  var muted = 'color:#5f6368;font-size:13px;';
  var html = [];
  html.push('<div style="font-family:Arial,Helvetica,sans-serif;font-size:15px;line-height:1.45;color:#202124;max-width:600px;">');
  if (d.dryRun) {
    html.push('<div style="background:#fff4e5;border:1px solid #f0c36d;border-radius:6px;padding:8px 10px;margin:0 0 12px 0;font-size:14px;">' + e(DIGEST_DRY_RUN_LINE_) + '</div>');
  }
  if (d.empty) {
    html.push('<p style="' + p + '"><b>Nothing new today</b>: no new kit, no email, no reply.</p>');
    html.push('<p style="' + p + muted + '">' + e(digestCollectedLine_(d) + ' All sources OK.') + '</p>');
  } else {
    digestSections_(d).forEach(function (s) {
      html.push('<h3 style="font-size:16px;margin:16px 0 6px 0;color:#1a73e8;">' + e(s.title) + '</h3>');
      s.lines.forEach(function (l) {
        var row = '<div style="margin:0 0 10px 0;padding:0 0 8px 0;border-bottom:1px solid #eee;">';
        row += '<div' + (l.strong ? ' style="font-weight:bold;"' : '') + '>' + e(l.text) + '</div>';
        if (l.sub) row += '<div style="' + muted + '">' + e(l.sub) + '</div>';
        var links = (l.links || []).map(function (k) { return digestLink_(k.label, k.url); }).filter(String);
        if (links.length) row += '<div style="margin-top:3px;">' + links.join(' &nbsp;·&nbsp; ') + '</div>';
        html.push(row + '</div>');
      });
    });
    if (!d.problems.length) html.push('<p style="margin:12px 0 0 0;' + muted + '">' + e(digestCollectedLine_(d) + ' All sources OK.') + '</p>');
  }
  html.push('</div>');
  return html.join('\n');
}

/** Link only for http(s) URLs (no javascript: etc.); otherwise the escaped label + URL as text. */
function digestLink_(label, url) {
  var u = String(url || '').trim();
  if (!/^https?:\/\/[^\s<>"']+$/i.test(u)) return u ? digestEsc_(label + ': ' + u) : '';
  return '<a href="' + digestEsc_(u) + '" style="color:#1a73e8;text-decoration:none;font-weight:bold;">' + digestEsc_(label) + '</a>';
}

function digestEsc_(s) {
  return String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}
