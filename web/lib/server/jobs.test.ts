/** Run from the repo root: node --import tsx --test "web/lib/server/*.test.ts" */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeSheet } from './fakeSheet';
import { SheetStore } from './sheetCore';
import { HttpError } from './http';
import { cancelJob, getJobDetail, getStats, listJobs, parseListParams, parsePatch, patchJob, setDryRun, shortLocation } from './jobs';

const NOW = '2026-12-01T12:00:00+01:00';

function fixture() {
  return new FakeSheet({
    jobs: [
      { id: 'j-filtered', status: 'Filtered', title: 'Senior Dev', company: 'X', score: '', updated_at: '2026-11-30T10:00:00+01:00' },
      { id: 'j-new1', status: 'New', title: 'Junior React Dev', company: 'Acme', city: 'Sousse', work_mode: 'On-site', score: 62, updated_at: '2026-11-30T10:00:00+01:00' },
      { id: 'j-new2', status: 'New', title: 'Backend Développeur', company: 'Société Générale', location_raw: 'Remote', work_mode: 'Remote', score: 80, updated_at: '2026-11-30T09:00:00+01:00' },
      { id: 'j-new3', status: 'New', title: 'Not scored', company: 'Foo', score: '' },
      { id: 'j-rev1', status: 'Review', title: 'Full Stack (H/F)', company: 'Beta', score: 75, application_id: 'a-rev1', description: 'Long text', notes: 'old', updated_at: '2026-11-30T08:00:00+01:00' },
      { id: 'j-rev2', status: 'Review', title: 'Node dev', company: 'Gamma', score: 90, updated_at: '2026-11-29T08:00:00+01:00' },
      { id: 'j-q1', status: 'Queued', title: 'NestJS dev', company: 'Delta', score: 85, application_id: 'a-q1' },
      { id: 'j-q2', status: 'Queued', title: 'React dev', company: 'Eps', score: 71, application_id: 'a-q2' },
      { id: 'j-sent', status: 'Sent', title: 'AI eng', company: 'Zeta', score: 77, updated_at: '2026-11-28T08:00:00+01:00' },
      { id: 'j-int', status: 'Interview', title: 'Dev', company: 'Eta', score: 70, updated_at: '2026-11-30T11:00:00+01:00' },
      { id: 'j-closed', status: 'Closed', title: 'Old', company: 'Theta', score: 60, application_id: 'a-closed' },
      { id: 'j-rej', status: 'Rejected', title: 'Old2', company: 'Iota', score: 60 },
      { id: '', status: 'New', title: 'empty id row', score: 99 },
    ],
    applications: [
      { id: 'a-rev1', job_id: 'j-rev1', job_title: 'Full Stack Developer', channel: 'manual', send_status: 'Manual', cover_letter_file_id: 'FILE1', body: 'Hello', cover_letter_text: 'Letter', language: 'fr', queued_at: '2026-12-01T08:00:00+01:00' },
      { id: 'a-q1', job_id: 'j-q1', job_title: 'NestJS Developer', channel: 'email', send_status: 'Pending', send_after: '2026-12-01T15:00:00+01:00', queued_at: '2026-11-29T08:00:00+01:00' },
      { id: 'a-q2', job_id: 'j-q2', channel: 'email', send_status: 'Pending', send_after: '2026-12-01T13:00:00+01:00', queued_at: '2026-12-01T09:00:00+01:00' },
      { id: 'a-new1', job_id: 'j-new1', channel: 'manual', send_status: 'Manual' }, // linked only by job_id
      { id: 'a-closed', job_id: 'j-closed', channel: 'manual', send_status: 'Cancelled' },
    ],
    config: [
      { key: 'score_threshold', value: '70', type: 'number' },
      { key: 'dry_run', value: 'TRUE', type: 'boolean' },
    ],
    source_health: [
      { id: 'h1', run_id: 'r1', run_at: '2026-11-30T19:00:00+01:00', source: 'Remotive', fetched: 10, new_after_dedupe: 2, passed_filter: 1 },
      { id: 'h2', run_id: 'r2', run_at: '2026-12-01T06:00:00+01:00', source: 'Remotive', fetched: 12, new_after_dedupe: 3, passed_filter: 2 },
      { id: 'h3', run_id: 'r2', run_at: '2026-12-01T06:00:05+01:00', source: 'Keejob', fetched: 0, error: 'timeout', alert: true },
    ],
  });
}

const setup = () => {
  const sheet = fixture();
  return { sheet, store: new SheetStore(sheet) };
};

async function rejects(p: Promise<unknown>, status: number, re?: RegExp) {
  await assert.rejects(p, (e: unknown) => e instanceof HttpError && e.status === status && (!re || re.test(e.message)));
}

const params = (q: string) => parseListParams(new URLSearchParams(q));

test('list views: statuses, sorting, never Filtered, empty-id rows skipped', async () => {
  const { store } = setup();
  assert.deepEqual((await listJobs(store, params('view=review'))).map((c) => c.id), ['j-rev2', 'j-rev1']);
  assert.deepEqual((await listJobs(store, params('view=queued'))).map((c) => c.id), ['j-q2', 'j-q1']);
  assert.deepEqual((await listJobs(store, params('view=applied'))).map((c) => c.id), ['j-int', 'j-sent']);
  assert.deepEqual((await listJobs(store, params('view=archive'))).map((c) => c.id).sort(), ['j-closed', 'j-rej']);
  assert.deepEqual((await listJobs(store, params('view=explore'))).map((c) => c.id), ['j-new2', 'j-new1']);
  assert.deepEqual((await listJobs(store, params('view=explore&minScore=70'))).map((c) => c.id), ['j-new2']);
  assert.deepEqual((await listJobs(store, params('view=explore&q=societe'))).map((c) => c.id), ['j-new2']);
  assert.deepEqual((await listJobs(store, params('view=explore&q=REACT'))).map((c) => c.id), ['j-new1']);
  assert.equal((await listJobs(store, params('view=explore&limit=1'))).length, 1);
});

test('card mapping: cleaned title, kit/pdf, channel, sendAfter only for Queued, location', async () => {
  const { store } = setup();
  const [rev2, rev1] = await listJobs(store, params('view=review'));
  assert.equal(rev1!.title, 'Full Stack Developer');
  assert.equal(rev1!.hasKit, true);
  assert.equal(rev1!.hasPdf, true);
  assert.equal(rev1!.channel, 'manual');
  assert.equal(rev2!.hasKit, false);
  assert.equal(rev2!.channel, '');
  assert.equal(rev2!.score, 90);
  const q = (await listJobs(store, params('view=queued')))[0]!;
  assert.equal(q.sendAfter, '2026-12-01T13:00:00+01:00');
  assert.equal(q.title, 'React dev'); // application has no job_title
  const explore = await listJobs(store, params('view=explore'));
  assert.equal(explore[1]!.hasKit, true); // linked by applications.job_id only
  assert.equal(explore[1]!.location, 'Sousse');
  assert.equal(explore[0]!.location, 'Remote');
});

test('list params validation', () => {
  assert.throws(() => params('view=nope'), HttpError);
  assert.throws(() => params('view=explore&minScore=abc'), HttpError);
  assert.throws(() => params('view=explore&limit=0'), HttpError);
  assert.equal(params('view=explore&limit=5000').limit, 2000);
  assert.equal(params('view=explore').limit, 2000, 'no silent cap: the whole list by default');
  assert.equal(params('').view, 'review');
});

test('detail: description + long application cells, cover letter url, 404', async () => {
  const { store } = setup();
  const d = await getJobDetail(store, 'j-rev1');
  assert.equal(d.description, 'Long text');
  assert.equal(d.notes, 'old');
  assert.equal(d.application?.body, 'Hello');
  assert.equal(d.application?.coverLetterText, 'Letter');
  assert.equal(d.application?.language, 'fr');
  assert.equal(d.application?.coverLetterUrl, 'https://drive.google.com/file/d/FILE1/view');
  assert.equal((await getJobDetail(store, 'j-rev2')).application, null);
  await rejects(getJobDetail(store, 'missing'), 404);
});

test('applied on a Queued job: job Sent + application Sent (sender will never send it); only changed cells written', async () => {
  const { sheet, store } = setup();
  const d = await patchJob(store, 'j-q1', { action: 'applied' }, NOW);
  assert.equal(d.status, 'Sent');
  assert.equal(sheet.row('jobs', 'j-q1')!.status, 'Sent');
  assert.equal(sheet.row('jobs', 'j-q1')!.updated_at, NOW);
  assert.equal(sheet.row('applications', 'a-q1')!.send_status, 'Sent');
  assert.equal(sheet.row('applications', 'a-q1')!.sent_at, NOW);
  const written = sheet.writes.map((w) => w.range);
  // jobs: status (D) + updated_at (C) are adjacent -> one range; applications: send_status + sent_at
  assert.deepEqual(written.sort(), ["'applications'!M3:M3", "'applications'!P3:P3", "'jobs'!C8:D8"].sort());
});

test('not_interested on a Queued job: Closed + application Cancelled; on Review with Manual kit', async () => {
  const { sheet, store } = setup();
  await patchJob(store, 'j-q2', { action: 'not_interested' }, NOW);
  assert.equal(sheet.row('jobs', 'j-q2')!.status, 'Closed');
  assert.equal(sheet.row('applications', 'a-q2')!.send_status, 'Cancelled');
  assert.equal(sheet.row('applications', 'a-q2')!.error, 'not interested (Selim)');
  await patchJob(store, 'j-rev1', { action: 'not_interested' }, NOW);
  assert.equal(sheet.row('applications', 'a-rev1')!.send_status, 'Cancelled');
  assert.equal(sheet.row('applications', 'a-rev1')!.error, '');
});

test('transitions: 409 on invalid, interview/offer/rejected/reopen', async () => {
  const { sheet, store } = setup();
  await rejects(patchJob(store, 'j-new1', { action: 'interview' }, NOW), 409, /"New"/);
  await rejects(patchJob(store, 'j-sent', { action: 'applied' }, NOW), 409);
  await rejects(patchJob(store, 'j-closed', { action: 'not_interested' }, NOW), 409);
  await rejects(patchJob(store, 'j-filtered', { action: 'reopen' }, NOW), 409);
  assert.equal((await patchJob(store, 'j-sent', { action: 'interview' }, NOW)).status, 'Interview');
  assert.equal((await patchJob(store, 'j-sent', { action: 'offer' }, NOW)).status, 'Offer');
  await rejects(patchJob(store, 'j-sent', { action: 'rejected' }, NOW), 409); // Offer is final here
  assert.equal((await patchJob(store, 'j-int', { action: 'rejected' }, NOW)).status, 'Rejected');
  assert.equal((await patchJob(store, 'j-closed', { action: 'reopen' }, NOW)).status, 'Review'); // has a kit
  assert.equal((await patchJob(store, 'j-rej', { action: 'reopen' }, NOW)).status, 'New'); // no kit
  assert.equal(sheet.row('jobs', 'j-rej')!.updated_at, NOW);
});

test('optimistic check: a newer state written by Apps Script wins over a stale UI', async () => {
  const { sheet, store } = setup();
  sheet.set('jobs', 'j-q1', 'status', 'Sent'); // the sender sent it meanwhile
  sheet.set('applications', 'a-q1', 'send_status', 'Sent');
  await rejects(patchJob(store, 'j-q1', { action: 'not_interested' }, NOW), 409);
  await rejects(cancelJob(store, 'j-q1', NOW), 409);
  assert.equal(sheet.row('applications', 'a-q1')!.send_status, 'Sent');
  assert.equal(sheet.writes.length, 0);
});

test('rows found by id at call time (row order changed by another writer)', async () => {
  const { sheet, store } = setup();
  const grid = sheet.grids.get('jobs')!;
  grid.splice(1, 0, grid.splice(7, 1)[0]!); // move j-q1 to the top
  await patchJob(store, 'j-q1', { notes: 'call them' }, NOW);
  assert.equal(sheet.row('jobs', 'j-q1')!.notes, 'call them');
  assert.equal(sheet.row('jobs', 'j-q1')!.status, 'Queued'); // notes only: status untouched
  assert.equal(sheet.row('jobs', 'j-filtered')!.notes, '');
});

test('notes validation', () => {
  assert.throws(() => parsePatch({}), HttpError);
  assert.throws(() => parsePatch({ action: 'delete' }), HttpError);
  assert.throws(() => parsePatch({ notes: 'x'.repeat(2001) }), HttpError);
  assert.throws(() => parsePatch({ notes: 5 }), HttpError);
  assert.deepEqual(parsePatch({ action: 'offer', notes: '' }), { action: 'offer', notes: '' });
});

test('cancel: Queued + Pending only', async () => {
  const { sheet, store } = setup();
  const d = await cancelJob(store, 'j-q2', NOW);
  assert.equal(d.status, 'Review');
  assert.equal(d.application?.sendStatus, 'Cancelled');
  assert.equal(sheet.row('applications', 'a-q2')!.error, 'cancelled by Selim');
  await rejects(cancelJob(store, 'j-q2', NOW), 409);
  await rejects(cancelJob(store, 'j-rev1', NOW), 409);
});

test('stats + dry run toggle', async () => {
  const { sheet, store } = setup();
  const st = await getStats(store, Date.parse('2026-12-01T12:00:00+01:00'));
  const { appliedAll, explore, ...rest } = st.counts;
  assert.deepEqual(rest, { review: 2, queued: 2, applied: 1, replied: 0, interview: 1, offer: 0, newToday: 2, approval: 0 });
  // sidebar counts = the number of cards on the Applied and Explore screens
  assert.equal(appliedAll, (await listJobs(store, params('view=applied'))).length);
  assert.equal(explore, (await listJobs(store, params('view=explore'))).length);
  assert.ok(appliedAll >= 2 && explore >= 1, `${appliedAll} applied, ${explore} explore`);
  assert.equal(st.dryRun, true);
  assert.equal(st.lastRunAt, '2026-12-01T06:00:05+01:00');
  assert.deepEqual(st.sources.map((x) => [x.source, x.fetched, x.alert, x.error]), [['Remotive', 12, false, ''], ['Keejob', 0, true, 'timeout']]);
  const after = await setDryRun(store, false);
  assert.equal(after.dryRun, false);
  assert.equal(sheet.row('config', 'dry_run')!.value, 'FALSE');
  assert.equal(sheet.row('config', 'dry_run')!.type, 'boolean');
  assert.deepEqual(sheet.writes.map((w) => w.range), ["'config'!B3:B3"]);
});

test('enum validation before any write', async () => {
  const { sheet, store } = setup();
  const read = await store.read({ jobs: ['status'] });
  await assert.rejects(store.write(read, [{ tab: 'jobs', id: 'j-new1', cells: { status: 'Bogus' } }]));
  assert.equal(sheet.writes.length, 0);
});

test('location: a list of 4+ places is shortened (Worldwide if eligibility Worldwide, else 2 + "N more")', async () => {
  const countries = 'Afghanistan, Albania, Algeria, Andorra, Angola, Argentina';
  assert.equal(shortLocation(countries, 'Worldwide'), 'Worldwide');
  assert.equal(shortLocation(countries, 'EMEA'), 'Afghanistan, Albania +4 more');
  assert.equal(shortLocation('Germany; France; Spain; Italy', ''), 'Germany, France +2 more');
  const world = Array.from({ length: 201 }, (_, i) => `Country${i}`).join(', '); // Pavago-like list, eligibility Unknown
  assert.equal(shortLocation(world, 'Unknown'), 'Worldwide');
  assert.equal(shortLocation('Sousse, Sousse, Tunisia', 'Worldwide'), 'Sousse, Sousse, Tunisia'); // 3 places: kept
  assert.equal(shortLocation('Remote', 'Worldwide'), 'Remote');
  assert.equal(shortLocation('', 'Worldwide'), '');

  const sheet = new FakeSheet({
    jobs: [
      { id: 'p1', status: 'New', title: 'Dev', company: 'Pavago', location_raw: countries, remote_eligibility: 'Worldwide', score: 70 },
      { id: 'p2', status: 'New', title: 'Dev', company: 'Other', location_raw: `${countries}, Austria`, remote_eligibility: 'EMEA', score: 60 },
      { id: 'p3', status: 'New', title: 'Dev', company: 'Local', city: 'Sousse', location_raw: countries, score: 50 },
    ],
  });
  const store = new SheetStore(sheet);
  const cards = await listJobs(store, params('view=explore'));
  assert.deepEqual(cards.map((c) => c.location), ['Worldwide', 'Afghanistan, Albania +5 more', 'Sousse']);
  const d = await getJobDetail(store, 'p2');
  assert.equal(d.location, 'Afghanistan, Albania +5 more');
  assert.equal(d.remoteEligibility, 'EMEA');
});
