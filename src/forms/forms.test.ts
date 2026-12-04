import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { checkAnswer, deterministicAnswer } from './answers.js';
import { detectAts } from './detect.js';
import { robotsAllows } from './fetch.js';
import { parseGreenhouse, parseHtmlForm, parseLever, parseWorkable } from './parsers.js';
import type { FormContact, FormField, FormJob } from './types.js';

const fixture = (name: string) => readFileSync(new URL(`./fixtures/${name}`, import.meta.url), 'utf8');
const JOB: FormJob = {
  id: 'j1', title: 'Software Engineer', company: 'Acme', source: 'Greenhouse', url: 'https://boards.greenhouse.io/acme/jobs/1',
  applyUrl: '', workMode: 'Remote', city: '', locationRaw: 'Remote', remoteEligibility: 'Worldwide', description: '', language: 'en',
};
const CONTACT: FormContact = {
  firstName: 'Selim', lastName: 'Boudagga', email: 'a@b.tn', phone: '+216 00 000 000', linkedinUrl: 'https://www.linkedin.com/in/x',
  githubUrl: 'https://github.com/x', city: 'Sousse', country: { en: 'Tunisia', fr: 'Tunisie' }, noticePeriod: 'Available immediately', salaryExpectation: '',
};

test('detectAts: ATS links are recognized, job boards are not', () => {
  assert.ok(detectAts('https://boards.greenhouse.io/canonical/jobs/123456'));
  assert.ok(detectAts('https://jobs.lever.co/acme/0b1c2d3e-aaaa-bbbb-cccc-111122223333'));
  assert.ok(detectAts('https://jobs.ashbyhq.com/supabase/0b1c2d3e-aaaa-bbbb-cccc-111122223333'));
  assert.ok(detectAts('https://apply.workable.com/hirefellows/j/09D3268344/'));
  assert.equal(detectAts('https://www.tanitjobs.com/job/123/dev/'), undefined);
  assert.equal(detectAts('not a url'), undefined);
});

test('parsers: real fixtures give labelled fields; EEO questions are marked personal', () => {
  const gh = parseGreenhouse(JSON.parse(fixture('greenhouse.json')));
  assert.ok(gh.length > 3);
  assert.ok(gh.every((f) => f.label.trim() && f.kind));
  assert.ok(gh.some((f) => f.required));
  // EEO questions (compliance section or the company's own) are never answered for Selim
  const eeo = gh.filter((x) => /gender|race|ethnic|veteran|disabilit/i.test(x.label));
  assert.ok(eeo.length > 0);
  for (const f of eeo) {
    const a = deterministicAnswer(f, JOB, CONTACT);
    assert.ok(a, f.label);
    assert.equal(a.answer, '', f.label);
    assert.match(a.note, /Voluntary/);
  }

  const wk = parseWorkable(JSON.parse(fixture('workable.json')));
  assert.ok(wk.length > 0 && wk.every((f) => f.label.trim()));

  const lv = parseLever(fixture('lever.html'));
  assert.ok(lv.length > 0 && lv.every((f) => f.label.trim()));

  assert.equal(parseHtmlForm(fixture('login.html')), 'login');
  const careers = parseHtmlForm(fixture('careers.html'));
  assert.ok(Array.isArray(careers) && careers.length > 0);
});

test('robotsAllows: honours Disallow for all user agents', () => {
  const robots = 'User-agent: *\nDisallow: /apply\n';
  assert.equal(robotsAllows(robots, '/apply/123'), false);
  assert.equal(robotsAllows(robots, '/jobs/123'), true);
  assert.equal(robotsAllows('', '/apply'), true);
});

const ctx = { lang: 'en' as const, numbers: new Set(['0', '1', '77', '2026']), names: ['Celestial Wave Digital'] };
const field = (kind: FormField['kind'], extra: Partial<FormField> = {}): FormField => ({ label: 'Q', kind, required: true, ...extra });

test('checkAnswer: never lets an invented number, a CV remark or a wrong option through', () => {
  assert.deepEqual(checkAnswer(field('long'), { answer: 'I built a CRM used daily by 77 people.', note: '' }, ctx).problems, []);
  assert.match(checkAnswer(field('long'), { answer: 'I have 5 years of React.', note: '' }, ctx).problems.join(), /number 5/);
  assert.match(checkAnswer(field('long'), { answer: 'This is not listed on my CV.', note: '' }, ctx).problems.join(), /CV/);
  assert.match(checkAnswer(field('number'), { answer: 'one', note: '' }, ctx).problems.join(), /digits/);
  assert.deepEqual(checkAnswer(field('number'), { answer: 1, note: '' }, ctx).problems, []);
  const choice = field('choice', { options: ['Yes', 'No'] });
  assert.equal(checkAnswer(choice, { answer: 'yes', note: '' }, ctx).answer.answer, 'Yes');
  assert.match(checkAnswer(choice, { answer: 'Maybe', note: '' }, ctx).problems.join(), /not one of the options/);
  assert.match(checkAnswer(field('link'), { answer: 'github.com/x', note: '' }, ctx).problems.join(), /full URL/);
  // an empty required answer needs a note saying why
  assert.match(checkAnswer(field('long'), { answer: '', note: '' }, ctx).problems.join(), /without a note/);
  assert.deepEqual(checkAnswer(field('long'), { answer: '', note: 'Not on your CV: add it yourself.' }, ctx).problems, []);
});
