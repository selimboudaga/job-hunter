import assert from 'node:assert/strict';
import { test } from 'node:test';
import { LLMRateLimitError, LLMUnavailableError, type CompleteJson, type CompleteJsonOptions, type LLMRequest } from '../llm/types.js';
import { scoreBatch } from './batch.js';
import { buildSystemPrompt, buildUserPrompt, RESPONSE_SCHEMA } from './prompt.js';
import { BATCH_SIZE, DESCRIPTION_CHARS, type JobForScoring } from './types.js';
import { findBannedPhrase, fitFocusWrongLanguage, proofBank, validateItem } from './validate.js';

test('fit_focus language guard', () => {
  // the real case: English phrase returned for a French letter
  assert.equal(fitFocusWrongLanguage('the development and maintenance of business applications with SQL databases', 'fr'), true);
  assert.equal(fitFocusWrongLanguage("le développement et la maintenance d'applications métier avec des bases SQL", 'fr'), false);
  assert.equal(fitFocusWrongLanguage("le développement d'applications d'IA reposant sur des LLM", 'en'), true);
  assert.equal(fitFocusWrongLanguage('backend services built with NestJS and TypeScript', 'en'), false);
  assert.equal(fitFocusWrongLanguage('NestJS TypeScript backend APIs', 'fr'), false); // no function words: not judged
});

const llm: CompleteJsonOptions = { order: ['claude', 'gemini'], models: { claude: 'claude-haiku-5-5', gemini: 'gemini-2.5-flash' } };

const job = (over: Partial<JobForScoring> = {}): JobForScoring => ({
  id: 'job-1',
  source: 'Tanitjobs',
  url: 'https://example.com/job/1',
  title: 'Développeur Full Stack Junior',
  company: 'Acme',
  location_raw: 'Sousse, Tunisie',
  city: 'Sousse',
  work_mode: 'On-site',
  remote_eligibility: '',
  seniority: 'Junior',
  role_category: 'Full-Stack',
  language: 'fr',
  salary: '',
  posted_at: '2026-11-30T10:00:00+01:00',
  description: 'Nous recherchons un développeur NestJS / React (0-2 ans). Envoyez votre CV et lettre de motivation à rh@acme.tn. Contact : Mme Leila Ben Salah.',
  ...over,
});

const jobEn = job({
  id: 'job-2',
  title: 'Junior Backend Engineer',
  company: 'Globex',
  location_raw: 'Remote (EMEA)',
  city: '',
  work_mode: 'Remote',
  remote_eligibility: 'EMEA',
  language: 'en',
  description: 'Remote role open across EMEA. Node.js, TypeScript, PostgreSQL. Apply via our careers page.',
});

const goodFr = {
  id: 'job-1',
  score_reasons: 'Junior NestJS/React role in Sousse, matches WinouRent stack; asks 0–2 yrs.',
  score: 92,
  remote_eligibility: '',
  apply_method: 'email',
  hr_email: 'rh@acme.tn',
  hr_name: 'Leila Ben Salah',
  recommended_channel: 'Email CV and cover letter to rh@acme.tn',
  language: 'fr',
  needs_cover_letter: true,
  fit_focus: 'le développement de services NestJS en production',
  proof_1_id: 'winourent_saas',
  proof_2_id: 'proxym_ai_frontend',
  greeting: 'Madame Ben Salah,',
  salutation: 'Madame',
};

const goodEn = {
  id: 'job-2',
  score_reasons: 'Junior Node.js/TypeScript backend, remote EMEA.',
  score: 80,
  remote_eligibility: 'EMEA',
  apply_method: 'portal',
  hr_email: '',
  hr_name: '',
  recommended_channel: 'Apply on the company careers page.',
  language: 'en',
  needs_cover_letter: false,
  fit_focus: 'the development of TypeScript services in production',
  proof_1_id: 'winourent_saas',
  proof_2_id: 'internships_breadth',
  greeting: 'Dear Hiring Manager,',
  salutation: '',
};

/** Fake completeJson: records the request and returns `data` (or throws). */
function fake(data: unknown | (() => never)) {
  const calls: LLMRequest[] = [];
  const complete = (async (req: LLMRequest) => {
    calls.push(req);
    if (typeof data === 'function') (data as () => never)();
    return { data, provider: 'claude', model: 'claude-haiku-5-5' };
  }) as CompleteJson;
  return { complete, calls };
}

const quiet = () => {
  const warnings: string[] = [];
  return { warnings, onWarning: (id: string, m: string) => warnings.push(`${id}: ${m}`) };
};

const run = async (data: unknown, jobs: JobForScoring[] = [job(), jobEn]) => {
  const f = fake(data);
  const q = quiet();
  const res = await scoreBatch(jobs, { complete: f.complete, llm, onWarning: q.onWarning } as Parameters<typeof scoreBatch>[1]);
  return { res, calls: f.calls, warnings: q.warnings };
};

test('good reply for 2 jobs', async () => {
  const { res, calls, warnings } = await run({ jobs: [goodFr, goodEn] });
  assert.equal(calls.length, 1);
  assert.equal(calls[0]!.jsonSchema, RESPONSE_SCHEMA);
  assert.deepEqual(res.failed, []);
  assert.equal(res.provider, 'claude');
  assert.equal(res.model, 'claude-haiku-5-5');
  assert.equal(res.scores.length, 2);
  assert.deepEqual(res.scores[0], { ...goodFr });
  assert.deepEqual(res.scores[1], { ...goodEn });
  assert.deepEqual(warnings, []);
});

test('reply items in a different order are matched by id', async () => {
  const { res } = await run({ jobs: [goodEn, goodFr] });
  assert.deepEqual(
    res.scores.map((s) => [s.id, s.score]),
    [
      ['job-1', 92],
      ['job-2', 80],
    ],
  );
});

test('one item missing -> failed', async () => {
  const { res } = await run({ jobs: [goodEn, { ...goodFr, id: 'unknown' }] });
  assert.deepEqual(res.scores.map((s) => s.id), ['job-2']);
  assert.deepEqual(res.failed, [{ id: 'job-1', reason: 'missing from the LLM reply' }]);
});

test('missing or NaN score -> failed', async () => {
  const { res } = await run({ jobs: [{ ...goodFr, score: 'high' }, { ...goodEn, score: undefined }] });
  assert.equal(res.scores.length, 0);
  assert.equal(res.failed.length, 2);
  assert.match(res.failed[0]!.reason, /score/);
});

test('invented hr_email is removed and apply_method downgraded', async () => {
  const noEmail = job({ description: 'Nous recherchons un développeur NestJS / React (0-2 ans). Postulez sur notre site.' });
  const { res, warnings } = await run(
    { jobs: [goodEn, { ...goodEn, id: 'job-1', language: 'fr', fit_focus: 'le développement de services backend en TypeScript', hr_email: 'jobs@acme.com', apply_method: 'email' }] },
    [noEmail, jobEn],
  );
  const s = res.scores.find((x) => x.id === 'job-1')!;
  assert.equal(s.hr_email, '');
  assert.equal(s.apply_method, 'portal');
  assert.doesNotMatch(s.recommended_channel, /jobs@acme\.com/);
  assert.ok(warnings.some((w) => w.includes('hr_email')));
});

test('invented hr_email is replaced by the address the posting gives for the CV', () => {
  const v = validateItem({ ...goodFr, hr_email: 'jobs@acme.com' }, job());
  assert.ok(v.ok);
  assert.equal(v.score.hr_email, 'rh@acme.tn');
  assert.equal(v.score.apply_method, 'email');
});

test('code finds the application email the AI missed (beyond the 3,500 characters it reads)', () => {
  const long = job({ description: `${'Mission et profil. '.repeat(250)}\nMerci d'envoyer votre CV à l'adresse suivante : recrutement.dev@acme.tn` });
  const v = validateItem({ ...goodFr, hr_email: '', hr_name: '', greeting: 'Madame, Monsieur,', salutation: 'Madame, Monsieur', apply_method: 'portal', recommended_channel: 'Apply on the job board.' }, long);
  assert.ok(v.ok);
  assert.equal(v.score.hr_email, 'recrutement.dev@acme.tn');
  assert.equal(v.score.apply_method, 'email');
  assert.equal(v.score.recommended_channel, 'Email your CV to recrutement.dev@acme.tn');
  assert.ok(v.warnings.some((w) => w.includes('apply_method portal -> email')));
});

test('accommodation address chosen by the AI is dropped; the portal stays the method', () => {
  const airbnb = job({
    language: 'en',
    description: 'Apply on our careers site. If you need a reasonable accommodation during the process, contact reasonableaccommodations@airbnb.com.',
  });
  const v = validateItem({ ...goodEn, id: 'job-1', hr_email: 'reasonableaccommodations@airbnb.com', apply_method: 'email' }, airbnb);
  assert.ok(v.ok);
  assert.equal(v.score.hr_email, '');
  assert.equal(v.score.apply_method, 'portal');
});

test('a recruiting mailbox without "send your CV" context fills hr_email but does not force the email method', () => {
  const footer = job({ language: 'en', description: 'Apply through the form below.\n\nAbout us: offices in Sousse and Paris.\nCareers team: careers@acme.tn' });
  const v = validateItem({ ...goodEn, id: 'job-1', apply_method: 'form', hr_email: '' }, footer);
  assert.ok(v.ok);
  assert.equal(v.score.hr_email, 'careers@acme.tn');
  assert.equal(v.score.apply_method, 'form');
});

test('hr_email written in the posting is kept (case-insensitive), hr_name not in posting removed', () => {
  const v = validateItem({ ...goodFr, hr_email: 'RH@Acme.tn', hr_name: 'Sarah Connor', greeting: 'Madame Connor,' }, job());
  assert.ok(v.ok);
  assert.equal(v.score.hr_email, 'RH@Acme.tn');
  assert.equal(v.score.apply_method, 'email');
  assert.equal(v.score.hr_name, '');
  assert.equal(v.score.greeting, 'Madame, Monsieur,'); // personalized greeting without a verified name -> generic
  assert.equal(v.score.salutation, 'Madame, Monsieur');
});

test('wrong proof type corrected', () => {
  const v = validateItem({ ...goodEn, proof_1_id: 'proxym_ai_frontend', proof_2_id: 'ai_assistant' }, jobEn);
  assert.ok(v.ok);
  assert.equal(v.score.proof_1_id, 'winourent_saas');
  assert.equal(v.score.proof_2_id, 'internships_breadth');
  assert.equal(v.warnings.length, 2);
  const v2 = validateItem({ ...goodEn, proof_1_id: 'nope' }, jobEn);
  assert.ok(v2.ok);
  assert.equal(v2.score.proof_1_id, 'winourent_saas');
});

test('fit_focus: too long blanked, too short blanked, final period stripped', () => {
  const long = validateItem({ ...goodEn, fit_focus: 'the design and development of scalable backend services and APIs for the company platform' }, jobEn);
  assert.ok(long.ok);
  assert.equal(long.score.fit_focus, '');
  const short = validateItem({ ...goodEn, fit_focus: 'backend services' }, jobEn);
  assert.ok(short.ok);
  assert.equal(short.score.fit_focus, '');
  const dot = validateItem({ ...goodEn, fit_focus: '  the development of TypeScript services in production. ' }, jobEn);
  assert.ok(dot.ok);
  assert.equal(dot.score.fit_focus, 'the development of TypeScript services in production');
});

test('banned phrase in fit_focus blanked', () => {
  const en = validateItem({ ...goodEn, fit_focus: 'building innovative TypeScript services in production' }, jobEn);
  assert.ok(en.ok);
  assert.equal(en.score.fit_focus, '');
  assert.ok(en.warnings.some((w) => w.includes('innovative')));
  const fr = validateItem({ ...goodFr, fit_focus: 'le développement dynamique de services NestJS' }, job());
  assert.ok(fr.ok);
  assert.equal(fr.score.fit_focus, '');
  // whole-word: FR "de plus" must not hit "de plusieurs"
  assert.equal(findBannedPhrase('le développement de plusieurs services NestJS', 'fr'), undefined);
  assert.equal(findBannedPhrase('une équipe passionnée', 'fr'), 'passionné');
  assert.equal(findBannedPhrase('frontend—backend work', 'en'), '—');
});

test('score 140 clamped to 100, 71.6 rounded', async () => {
  const { res } = await run({ jobs: [{ ...goodFr, score: 140 }, { ...goodEn, score: 71.6 }] });
  assert.deepEqual(
    res.scores.map((s) => s.score),
    [100, 72],
  );
});

test('enum guards: bad remote_eligibility falls back to the rule guess, bad language from the job', () => {
  const v = validateItem({ ...goodEn, remote_eligibility: 'Global', language: 'de', greeting: 'Hi team,' }, jobEn);
  assert.ok(v.ok);
  assert.equal(v.score.remote_eligibility, 'EMEA');
  assert.equal(v.score.language, 'en');
  assert.equal(v.score.greeting, 'Dear Hiring Manager,');
  assert.equal(v.score.salutation, '');
  const fr = validateItem({ ...goodFr, language: 'french', salutation: 'Cher ami' }, job());
  assert.ok(fr.ok);
  assert.equal(fr.score.language, 'fr');
  assert.equal(fr.score.salutation, 'Madame'); // derived from the greeting
});

test('misc coercions: needs_cover_letter, reasons truncated, salutation empty for EN, id mismatch invalid', () => {
  const v = validateItem({ ...goodEn, needs_cover_letter: 'yes', score_reasons: 'x'.repeat(500), salutation: 'Madame' }, jobEn);
  assert.ok(v.ok);
  assert.equal(v.score.needs_cover_letter, true);
  assert.equal(v.score.score_reasons.length, 300);
  assert.equal(v.score.salutation, '');
  assert.equal(validateItem({ ...goodEn, id: 'other' }, jobEn).ok, false);
  assert.equal(validateItem(null, jobEn).ok, false);
});

test('complete throwing -> all jobs failed, not thrown', async () => {
  const { res } = await run(() => {
    throw new LLMRateLimitError('quota exhausted');
  });
  assert.equal(res.scores.length, 0);
  assert.deepEqual(
    res.failed.map((f) => f.id),
    ['job-1', 'job-2'],
  );
  assert.match(res.failed[0]!.reason, /quota exhausted/);
});

test('LLMUnavailableError is rethrown so the caller stops the run', async () => {
  await assert.rejects(
    run(() => {
      throw new LLMUnavailableError('no provider configured');
    }),
    LLMUnavailableError,
  );
});

test('bad reply shape -> all failed', async () => {
  const { res } = await run({ result: 'nope' });
  assert.equal(res.failed.length, 2);
});

test('batch larger than BATCH_SIZE throws', async () => {
  const jobs = Array.from({ length: BATCH_SIZE + 1 }, (_, i) => job({ id: `j${i}` }));
  await assert.rejects(run({ jobs: [] }, jobs), /max 10/);
});

test('prompts: user prompt has every id and truncates descriptions; system prompt has proof ids and bands', () => {
  const long = 'word '.repeat(2000); // 10,000 chars
  const jobs = Array.from({ length: BATCH_SIZE }, (_, i) => job({ id: `id-${i}-xyz`, description: `${long}TAIL_MARKER` }));
  const user = buildUserPrompt(jobs);
  for (const j of jobs) assert.ok(user.includes(`id: ${j.id}`));
  assert.ok(!user.includes('TAIL_MARKER'));
  const descs = [...user.matchAll(/<description>\n([\s\S]*?)\n(?:\[…truncated\]\n)?<\/description>/g)].map((m) => m[1]!);
  assert.equal(descs.length, BATCH_SIZE);
  for (const d of descs) assert.ok(d.length <= DESCRIPTION_CHARS);
  assert.ok(user.includes('[…truncated]'));

  const sys = buildSystemPrompt();
  for (const p of proofBank()) assert.ok(sys.includes(p.id), p.id);
  for (const band of ['85–100', '70–84', '50–69', '25–49', '0–24']) assert.ok(sys.includes(band), band);
  assert.ok(sys.includes('ISSAT Sousse'));
  // rubric recalibration (2026-12-02): ranges by minimum, Tunisia floors, Tunis penalty capped, abroad rules unchanged
  assert.match(sys, /ranges count by their MINIMUM: "2 à 5 ans"/);
  assert.match(sys, /3 years or less asked \(minimum of the range\) = 55 or more/);
  assert.match(sys, /adjacent stack \(mobile React Native\/Flutter, PHP\/WordPress web, DevOps\) = 50–65/);
  assert.match(sys, /Tunis on-site\/hybrid = acceptable: score 5–10 points LOWER/);
  assert.match(sys, /OUTSIDE Tunisia = not wanted .* = 10 or less/);
  assert.match(sys, /US-only = 15 or less; EU-only .* = 40 or less/);

  const item = (RESPONSE_SCHEMA as { properties: { jobs: { items: { required: string[]; properties: object } } } }).properties.jobs.items;
  assert.deepEqual([...item.required].sort(), Object.keys(item.properties).sort());
  assert.equal(item.required.length, 15);

  console.log(`[size] system prompt ~${Math.round(sys.length / 4)} tokens; 10-job user prompt (full descriptions) ~${Math.round(user.length / 4)} tokens`);
});
