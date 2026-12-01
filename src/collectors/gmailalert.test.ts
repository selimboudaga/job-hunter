import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AppConfig } from '../sheet/config.js';
import { cleanTitle, createGmailAlertCollector, matchJobLink, messagesToAck, parseAlertEmail, type AlertMessage } from './gmailalert.js';
import type { CollectContext } from './types.js';

// SYNTHETIC fixtures, written from the known shape of these emails (not copied from real alerts).
// Check the parsers against real samples saved by debugSaveAlertSamples() (apps-script/Alerts.gs).

const LINKEDIN_HTML = `<html><head><style>.x{color:red}</style></head><body>
<table role="presentation" width="100%"><tbody>
<tr><td><h2>Your job alert for junior developer in Tunisia</h2><p>3 new jobs match your preferences.</p></td></tr>
<tr><td class="job-card">
  <table><tr>
    <td><a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc%3D%3D&amp;refId=xyz&amp;lipi=urn%3Ali%3Apage&amp;midToken=AQ&amp;trk=eml-email_job_alert_digest_01-job_card-0-jobcard_body&amp;trkEmail=eml-x"><img src="https://media.licdn.com/logo.png" alt="Acme Software" width="48"></a></td>
    <td>
      <a href="https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc%3D%3D&amp;refId=xyz&amp;trk=eml-email_job_alert_digest_01-job_card-0-jobcard_body_text"><p style="font-weight:600">Junior Full Stack Developer</p></a>
      <p>Acme Software&nbsp;·&nbsp;Sousse, Sousse, Tunisia (On-site)</p>
      <p><span>Actively recruiting</span></p>
      <p>Easy Apply</p>
    </td>
  </tr></table>
</td></tr>
<tr><td class="job-card">
  <a href="https://www.linkedin.com/comm/jobs/view/4023456789/?trackingId=def&amp;refId=uvw&amp;trk=eml-email_job_alert_digest_01-job_card-1-jobcard_body">
    <table><tr><td><img src="https://media.licdn.com/l2.png" alt="Nimbus Labs"></td><td>
      <p>Backend Engineer (Node.js) · Easy Apply</p>
      <p>Nimbus Labs &amp;amp; Co</p>
      <p>Tunisia (Remote)</p>
      <p>Promoted</p>
    </td></tr></table>
  </a>
</td></tr>
<tr><td class="job-card">
  <a href="https://www.linkedin.com/comm/jobs/view/4034567890/?trackingId=ghi"><img src="https://media.licdn.com/l3.png" alt="Orion AI"></a>
  <a href="https://www.linkedin.com/comm/jobs/view/4034567890/?trackingId=ghi">AI Engineer (LLM applications)</a>
  <div>Orion AI</div><div>Monastir, Tunisia (Hybrid)</div><div>2 company alumni work here</div>
</td></tr>
<tr><td>
  <a href="https://www.linkedin.com/comm/jobs/search?keywords=junior%20developer&amp;geoId=102134353">See all jobs</a>
  <a href="https://www.linkedin.com/comm/jobs/alerts?trk=eml">Manage alerts</a>
  <a href="https://www.linkedin.com/comm/psettings/email-unsubscribe?lipi=x">Unsubscribe</a>
</td></tr>
</tbody></table></body></html>`;

const INDEED_HTML = `<table width="100%"><tr><td>
  <a href="https://tn.indeed.com/rc/clk/dl?jk=1a2b3c4d5e6f7a8b&amp;from=ja&amp;qd=xyz&amp;rd=1&amp;tk=1h2&amp;alid=abc" style="text-decoration:none">
    <table>
      <tr><td><span style="color:#2557a7">new</span></td></tr>
      <tr><td><h2>Développeur Backend Node.js</h2></td></tr>
      <tr><td>Société Delta 4,1 ★</td></tr>
      <tr><td>Sousse</td></tr>
      <tr><td>Candidature facile</td></tr>
      <tr><td>Nous recherchons un développeur Node.js pour rejoindre notre équipe produit…</td></tr>
      <tr><td>Il y a 2 jours</td></tr>
    </table>
  </a>
</td></tr>
<tr><td>
  <a href="https://www.indeed.com/viewjob?jk=9f8e7d6c5b4a3210&amp;tk=xx&amp;from=ja">React Frontend Developer</a><br>
  <span>Orbit Remote Inc - Remote</span><br>
  <span>$40,000 - $55,000 a year</span><br>
  <span>Just posted</span>
</td></tr>
<tr><td><a href="https://www.indeed.com/jobs?q=developer&amp;l=Sousse&amp;from=ja">See more jobs</a></td></tr>
</table>`;

const TANITJOBS_HTML = `<div style="font-family:Arial">
<p>Bonjour Selim,</p>
<p>Voici les nouvelles offres correspondant à votre alerte « Informatique » :</p>
<div class="offre">
  <a href="https://www.tanitjobs.com/job/2081234/developpeur-full-stack-react-node/?utm_source=alert&amp;utm_medium=email">Développeur Full Stack React/Node</a><br>
  <span>Smart Solutions SARL</span> - <span>Sousse, Tunisie</span><br>
  <a href="https://www.tanitjobs.com/job/2081234/developpeur-full-stack-react-node/?utm_source=alert">Voir l'offre</a>
</div>
<hr>
<div class="offre">
  <a href="https://www.tanitjobs.com/job/2081299/ingenieur-ia-llm/">Ingénieur IA / LLM (H/F)</a><br>
  <span>DataNova</span><br><span>Monastir, Tunisie</span>
</div>
<p><a href="https://www.tanitjobs.com/jobs/">Voir toutes les offres</a> | <a href="https://www.tanitjobs.com/alerts/unsubscribe?id=1">Se désabonner</a></p>
</div>`;

const GENERIC_HTML = `<table>
<tr><td><a href="https://jobs.example-board.com/fr/companies/acme/jobs/developpeur-react-junior?utm_source=alert&amp;utm_campaign=x">Développeur React Junior</a><p>Acme · Télétravail total</p></td></tr>
<tr><td><a href="https://jobs.example-board.com/fr/companies/zeta/jobs/office-manager?utm_source=alert">Office Manager</a><p>Zeta · Paris</p></td></tr>
<tr><td><a href="https://jobs.example-board.com/fr/me/settings?utm=1">Manage my alerts</a> <a href="https://jobs.example-board.com/unsubscribe?u=1">Unsubscribe</a></td></tr>
</table>`;

const NON_JOB_HTML = `<table><tr><td>
<h1>You appeared in 12 searches this week</h1>
<a href="https://www.linkedin.com/comm/me/search-appearances?trk=eml">See all searches</a>
<a href="https://www.linkedin.com/comm/in/selim?trk=eml">Update your profile</a>
</td></tr></table>`;

const NOW = new Date('2026-12-01T12:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const msg = (id: string, threadId: string, from: string, subject: string, ageDays: number, html: string): AlertMessage => ({
  id,
  threadId,
  from,
  subject,
  date: daysAgo(ageDays),
  html,
});
const looksRelevant = (t: string) => /d[ée]velop|engineer|ing[ée]nieur|react|node|full.?stack|backend|frontend/i.test(t);

test('matchJobLink: provider ids and canonical URLs (tracking stripped)', () => {
  assert.deepEqual(matchJobLink('https://www.linkedin.com/comm/jobs/view/4012345678/?trackingId=abc&refId=x'), {
    provider: 'LinkedIn',
    id: 'linkedin:4012345678',
    url: 'https://www.linkedin.com/jobs/view/4012345678/',
  });
  assert.equal(matchJobLink('https://www.linkedin.com/jobs/view/junior-developer-at-acme-4012345678?trk=x')?.id, 'linkedin:4012345678');
  assert.equal(matchJobLink('https://www.linkedin.com/comm/jobs/search?currentJobId=4099999999&keywords=x')?.id, 'linkedin:4099999999');
  assert.equal(matchJobLink('https://www.linkedin.com/comm/jobs/search?keywords=junior'), undefined);
  assert.deepEqual(matchJobLink('https://tn.indeed.com/rc/clk?jk=1A2B3C4D5E6F7A8B&from=ja'), {
    provider: 'Indeed',
    id: 'indeed:1a2b3c4d5e6f7a8b',
    url: 'https://tn.indeed.com/viewjob?jk=1a2b3c4d5e6f7a8b',
  });
  // tracking host -> www.indeed.com; link wrapped in a redirect parameter
  assert.equal(
    matchJobLink('https://click.indeed.com/x?url=https%3A%2F%2Fengage.indeed.com%2Fviewjob%3Fjk%3D0123456789abcdef')?.url,
    'https://www.indeed.com/viewjob?jk=0123456789abcdef',
  );
  assert.deepEqual(matchJobLink('https://www.tanitjobs.com/job/2081234/developpeur-full-stack/?utm_source=alert'), {
    provider: 'Tanitjobs',
    id: 'tanitjobs:2081234',
    url: 'https://www.tanitjobs.com/job/2081234/developpeur-full-stack/',
  });
  assert.deepEqual(matchJobLink('https://www.keejob.com/offres-emploi/249641/d%C3%A9veloppeur-web/?utm=1'), {
    provider: 'Keejob',
    id: 'keejob:249641',
    url: 'https://www.keejob.com/offres-emploi/249641/d%C3%A9veloppeur-web/',
  });
  assert.equal(matchJobLink('https://www.glassdoor.com/partner/jobListing.htm?pos=101&jobListingId=1009012345678&ao=1')?.id, 'glassdoor:1009012345678');
  assert.equal(matchJobLink('https://example.com/careers/42'), undefined);
});

test('cleanTitle drops badges', () => {
  assert.equal(cleanTitle('Backend Engineer (Node.js) · Easy Apply'), 'Backend Engineer (Node.js)');
  assert.equal(cleanTitle('new  Junior   Developer'), 'Junior Developer');
  assert.equal(cleanTitle('New Grad Software Engineer'), 'New Grad Software Engineer');
  assert.equal(cleanTitle('Dev&eacute;loppeur React (new)'), 'Devéloppeur React');
});

test('LinkedIn alert: title, company, location, remote flag, canonical URL', () => {
  const jobs = parseAlertEmail(msg('m1', 't1', 'LinkedIn <jobalerts-noreply@linkedin.com>', 'Junior developer: 3 new jobs', 1, LINKEDIN_HTML), looksRelevant);
  const postedAt = new Date(daysAgo(1));
  const note = 'From a LinkedIn job alert email (no description available).';
  assert.deepEqual(jobs, [
    {
      source: 'GmailAlert',
      sourceJobId: 'linkedin:4012345678',
      url: 'https://www.linkedin.com/jobs/view/4012345678/',
      title: 'Junior Full Stack Developer',
      company: 'Acme Software',
      location: 'Sousse, Sousse, Tunisia (On-site)',
      postedAt,
      descriptionHtml: note,
    },
    {
      source: 'GmailAlert',
      sourceJobId: 'linkedin:4023456789',
      url: 'https://www.linkedin.com/jobs/view/4023456789/',
      title: 'Backend Engineer (Node.js)',
      company: 'Nimbus Labs & Co',
      location: 'Tunisia (Remote)',
      remote: true,
      postedAt,
      descriptionHtml: note,
    },
    {
      source: 'GmailAlert',
      sourceJobId: 'linkedin:4034567890',
      url: 'https://www.linkedin.com/jobs/view/4034567890/',
      title: 'AI Engineer (LLM applications)',
      company: 'Orion AI',
      location: 'Monastir, Tunisia (Hybrid)',
      postedAt,
      descriptionHtml: note,
    },
  ]);
});

test('Indeed alert: jk links, country domain kept, rating/badges removed, salary kept', () => {
  const jobs = parseAlertEmail(msg('m2', 't2', 'Indeed <alert@indeed.com>', '2 nouveaux emplois', 2, INDEED_HTML), looksRelevant);
  assert.equal(jobs.length, 2);
  assert.deepEqual(
    jobs.map((j) => ({ id: j.sourceJobId, url: j.url, title: j.title, company: j.company, location: j.location, remote: j.remote, salary: j.salary })),
    [
      {
        id: 'indeed:1a2b3c4d5e6f7a8b',
        url: 'https://tn.indeed.com/viewjob?jk=1a2b3c4d5e6f7a8b',
        title: 'Développeur Backend Node.js',
        company: 'Société Delta',
        location: 'Sousse',
        remote: undefined,
        salary: undefined,
      },
      {
        id: 'indeed:9f8e7d6c5b4a3210',
        url: 'https://www.indeed.com/viewjob?jk=9f8e7d6c5b4a3210',
        title: 'React Frontend Developer',
        company: 'Orbit Remote Inc',
        location: 'Remote',
        remote: true,
        salary: '$40,000 - $55,000 a year',
      },
    ],
  );
  assert.equal(jobs[0]!.descriptionHtml, 'From an Indeed job alert email (no description available).');
});

test('Tanitjobs alert: "Company - Location" and separate lines, French note', () => {
  const jobs = parseAlertEmail(msg('m3', 't3', 'Tanitjobs <alertes@tanitjobs.com>', 'Nouvelles offres', 2, TANITJOBS_HTML), looksRelevant);
  assert.deepEqual(
    jobs.map((j) => [j.sourceJobId, j.url, j.title, j.company, j.location]),
    [
      ['tanitjobs:2081234', 'https://www.tanitjobs.com/job/2081234/developpeur-full-stack-react-node/', 'Développeur Full Stack React/Node', 'Smart Solutions SARL', 'Sousse, Tunisie'],
      ['tanitjobs:2081299', 'https://www.tanitjobs.com/job/2081299/ingenieur-ia-llm/', 'Ingénieur IA / LLM (H/F)', 'DataNova', 'Monastir, Tunisie'],
    ],
  );
  assert.equal(jobs[0]!.descriptionHtml, 'Offre reçue par une alerte e-mail Tanitjobs (aucune description disponible).');
});

test('Tanitjobs alert (real 2026-12 format): "title | city", location line, then company', () => {
  const html =
    '<p>Voici les dernières offres:</p><p></p>' +
    '<p><strong><a href="http://www.tanitjobs.com/job/2079918/developpeur-react-sousse/">Développeur React (H/F) – 2 ans d\'expérience | Sousse</a></strong><br />Sousse, Sousse, Tunisie<br />EL MAZRAA</p><p></p>' +
    '<p><strong><a href="http://www.tanitjobs.com/job/2079924/technicien-logistique-h-f-grombalia/">Technicien logistique (H/F)  | Grombalia</a></strong><br />Grombalia, Nabeul, Tunisie<br />AMAL BATIMENT</p>';
  const jobs = parseAlertEmail(msg('m9', 't9', '"Tanitjobs.com" <contact@tanitjobs.com>', 'Tanitjobs.com: Alerte Emploi', 1, html), looksRelevant);
  assert.deepEqual(
    jobs.map((j) => [j.sourceJobId, j.title, j.company, j.location]),
    [
      ['tanitjobs:2079918', "Développeur React (H/F) – 2 ans d'expérience", 'EL MAZRAA', 'Sousse, Sousse, Tunisie'],
      ['tanitjobs:2079924', 'Technicien logistique (H/F)', 'AMAL BATIMENT', 'Grombalia, Nabeul, Tunisie'],
    ],
  );
});

test('generic fallback: dev-looking link titles only, id = sha1 of the URL without query', () => {
  const jobs = parseAlertEmail(msg('m4', 't4', 'Board <alerts@example-board.com>', 'New jobs for you', 2, GENERIC_HTML), looksRelevant);
  assert.equal(jobs.length, 1);
  const j = jobs[0]!;
  assert.match(j.sourceJobId, /^alert:[0-9a-f]{40}$/);
  assert.equal(j.url, 'https://jobs.example-board.com/fr/companies/acme/jobs/developpeur-react-junior?utm_source=alert&utm_campaign=x');
  assert.deepEqual([j.title, j.company, j.location, j.remote], ['Développeur React Junior', 'Acme', 'Télétravail total', true]);
  assert.equal(j.descriptionHtml, 'From a job alert email (example-board.com) (no description available).');
  // same job, other tracking params -> same id
  const again = parseAlertEmail({ ...msg('m5', 't5', 'x <a@example-board.com>', 's', 1, GENERIC_HTML.replace('utm_campaign=x', 'utm_campaign=y')) }, looksRelevant);
  assert.equal(again[0]!.sourceJobId, j.sourceJobId);
});

test('non-job email: no jobs', () => {
  assert.deepEqual(parseAlertEmail(msg('m6', 't6', 'LinkedIn <messages-noreply@linkedin.com>', 'You appeared in 12 searches', 1, NON_JOB_HTML), looksRelevant), []);
});

test('messagesToAck: only messages older than 3 days, never a thread that still holds a recent one', () => {
  const list = [
    msg('new', 'tA', 'f', 's', 1, ''),
    msg('oldSameThread', 'tA', 'f', 's', 5, ''),
    msg('old', 'tB', 'f', 's', 4, ''),
    msg('edge', 'tC', 'f', 's', 2.9, ''),
    { ...msg('badDate', 'tD', 'f', 's', 6, ''), date: 'not a date' },
  ];
  assert.deepEqual(messagesToAck(list, NOW), ['old']);
});

function makeCtx(): CollectContext & { warnings: string[] } {
  const warnings: string[] = [];
  return {
    cfg: {} as AppConfig,
    now: NOW,
    warn: (m) => warnings.push(m),
    isKnown: () => false,
    looksRelevant,
    warnings,
  };
}

test('collector: lists, parses, dedupes across emails, warns on unparsable ones, acks only old messages', async () => {
  const calls: Array<[string, object]> = [];
  const messages = [
    msg('li-new', 'tLI', 'LinkedIn <jobalerts-noreply@linkedin.com>', 'Junior developer: 3 new jobs', 1, LINKEDIN_HTML),
    msg('in-old', 'tIN', 'Indeed <alert@indeed.com>', '2 nouveaux emplois', 4, INDEED_HTML),
    // same LinkedIn jobs again in an older email of the same thread (Gmail groups alerts with the same subject)
    msg('li-old', 'tLI', 'LinkedIn <jobalerts-noreply@linkedin.com>', 'Junior developer: 3 new jobs', 5, LINKEDIN_HTML),
    msg('tj-old', 'tTJ', 'Tanitjobs <alertes@tanitjobs.com>', 'Nouvelles offres', 5, TANITJOBS_HTML),
    msg('nj-old', 'tNJ', 'LinkedIn <messages-noreply@linkedin.com>', 'You appeared in 12 searches', 6, NON_JOB_HTML),
  ];
  const collector = createGmailAlertCollector({
    env: { APPS_SCRIPT_URL: 'https://x/exec', APPS_SCRIPT_TOKEN: 't' },
    isDryRun: () => false,
    call: async (action, payload) => {
      calls.push([action, payload]);
      return action === 'listAlerts' ? { ok: true, messages } : { ok: true, acked: 3 };
    },
  });
  assert.equal(collector.source, 'GmailAlert');
  assert.ok(!collector.costly);
  assert.equal(collector.enabled?.(), true);

  const ctx = makeCtx();
  const jobs = await collector.collect(ctx);
  assert.equal(jobs.length, 3 + 2 + 2);
  assert.equal(new Set(jobs.map((j) => j.sourceJobId)).size, jobs.length);
  // the newest email's copy is kept
  assert.equal(jobs.find((j) => j.sourceJobId === 'linkedin:4012345678')!.postedAt!.toISOString(), daysAgo(1));

  assert.equal(calls[0]![0], 'listAlerts');
  assert.deepEqual(calls[1], ['ackAlerts', { messageIds: ['in-old', 'tj-old', 'nj-old'] }]);
  assert.equal(calls.length, 2);
  assert.equal(ctx.warnings.length, 1);
  assert.match(ctx.warnings[0]!, /1 email\(s\) gave no job.*"You appeared in 12 searches"/);
});

test('collector: dry run does not ack; ack failure is only a warning; list failure throws', async () => {
  const messages = [msg('old', 't1', 'Indeed <alert@indeed.com>', 's', 5, INDEED_HTML)];
  const actions: string[] = [];
  const dry = createGmailAlertCollector({
    env: {},
    isDryRun: () => true,
    call: async (action) => {
      actions.push(action);
      return { ok: true, messages };
    },
  });
  assert.equal(dry.enabled?.(), false);
  const ctx = makeCtx();
  assert.equal((await dry.collect(ctx)).length, 2);
  assert.deepEqual(actions, ['listAlerts']);
  assert.match(ctx.warnings.join('\n'), /dry run, 1 alert email/);

  const failingAck = createGmailAlertCollector({
    isDryRun: () => false,
    call: async (action) => {
      if (action === 'ackAlerts') throw new Error('Apps Script "ackAlerts" returned HTTP 500');
      return { ok: true, messages };
    },
  });
  const ctx2 = makeCtx();
  assert.equal((await failingAck.collect(ctx2)).length, 2);
  assert.match(ctx2.warnings.join('\n'), /could not move old alert emails.*HTTP 500/);

  const failingList = createGmailAlertCollector({
    call: async () => {
      throw new Error('Apps Script "listAlerts" rejected: unauthorized');
    },
  });
  await assert.rejects(failingList.collect(makeCtx()), /unauthorized/);
});
