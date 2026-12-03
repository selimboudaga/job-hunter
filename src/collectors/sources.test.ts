import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalize } from '../pipeline/normalize.js';
import { ashbyJob, greenhouseJob, leverJob, parseWatchlist } from './ats.js';
import { toRawJob as workableJob } from './workable.js';

// Fixtures trimmed from the live APIs (2026-12-03).

test('Workable search job -> remote job open to Tunisia', () => {
  const raw = workableJob({
    id: '9738587d-828e-422a-a9e1-3fedb625f6af',
    title: 'Sr Java Microservices Developer',
    description: '<ul><li>Develop RESTful APIs using Java and Spring Boot frameworks.</li></ul>',
    requirementsSection: '<h3>Backend Development</h3><ul><li>Java</li></ul>',
    benefitsSection: '',
    url: 'https://jobs.workable.com/view/jF3ZqVhFkrUSE8RL8rmkge/remote-sr-java-microservices-developer-in-tunisia-at-innovationteam',
    employmentType: 'Full-time',
    locations: ['TELECOMMUTE', 'Tunisia'],
    location: { city: '', subregion: null, countryName: 'Tunisia' },
    created: '2026-11-25T12:21:14.781Z',
    company: { title: 'InnovationTeam' },
    workplace: 'remote',
  })!;
  assert.equal(raw.source, 'Workable');
  assert.equal(raw.company, 'InnovationTeam');
  assert.equal(raw.location, 'Tunisia');
  assert.equal(raw.remote, true);
  assert.equal(raw.postedAt?.toISOString(), '2026-11-25T12:21:14.781Z');
  assert.match(raw.descriptionHtml, /Spring Boot[\s\S]*Backend Development/);
  const n = normalize(raw);
  assert.equal(n.workMode, 'Remote');
  assert.equal(n.remoteEligibility, 'Tunisia');
});

test('Workable hybrid job in Tunis; incomplete job skipped', () => {
  const raw = workableJob({
    id: 'x1',
    title: 'Développeur(se) portail / Tableaux de bord - Jumeau numérique',
    url: 'https://jobs.workable.com/view/abc',
    location: { city: 'Tunis', subregion: 'Tunis Governorate', countryName: 'Tunisia' },
    company: { title: 'TEHORA' },
    workplace: 'hybrid',
    created: '2026-04-25T18:18:38.339Z',
  })!;
  assert.equal(raw.location, 'Tunis, Tunisia (Hybrid)');
  assert.equal(raw.remote, false);
  const n = normalize(raw);
  assert.equal(n.workMode, 'Hybrid');
  assert.equal(n.city, 'Tunis');
  assert.equal(workableJob({ id: 'x2', title: 'Dev', url: 'u', company: { title: '' } }), undefined);
});

test('Greenhouse job (Canonical): escaped HTML decoded, home-based worldwide = remote', () => {
  const raw = greenhouseJob(
    {
      id: 8379825,
      title: 'Graduate Software Engineer, Open Source and Linux, Canonical Ubuntu',
      absolute_url: 'https://job-boards.greenhouse.io/canonical/jobs/8379825',
      company_name: 'Canonical',
      location: { name: 'Home based - Worldwide' },
      first_published: '2026-11-16T08:39:36-05:00',
      updated_at: '2026-11-16T08:39:36-05:00',
      content: '&lt;p&gt;We are hiring &lt;strong&gt;2026 and 2027 Graduate Software Engineers&lt;/strong&gt; into engineering teams around the world.&lt;/p&gt;',
    },
    { token: 'canonical', name: 'Canonical' },
  )!;
  assert.equal(raw.sourceJobId, 'canonical:8379825');
  assert.equal(raw.remote, true);
  assert.equal(raw.descriptionHtml.startsWith('<p>We are hiring <strong>'), true);
  const n = normalize(raw);
  assert.equal(n.workMode, 'Remote');
  assert.equal(n.remoteEligibility, 'Worldwide');
  assert.match(n.descriptionText, /^We are hiring 2026 and 2027 Graduate Software Engineers/);
  const emea = normalize(greenhouseJob({ id: 1, title: 'Junior Product Manager', absolute_url: 'u', location: { name: 'Home based - EMEA' } }, { token: 'canonical', name: 'Canonical' })!);
  assert.equal(emea.remoteEligibility, 'EMEA');
  assert.equal(emea.company, 'Canonical'); // falls back to the watchlist name
  const office = normalize(greenhouseJob({ id: 2, title: 'Graduate SDR (UK)', absolute_url: 'u', location: { name: 'Office Based - London, UK' } }, { token: 'canonical', name: 'Canonical' })!);
  assert.equal(office.workMode, 'On-site');
});

test('Ashby job (PostHog) and Lever job', () => {
  const a = ashbyJob(
    {
      id: 'db808740-242e-4a40-ad43-d41f26c049d7',
      title: ' Technical Support Engineer',
      jobUrl: 'https://jobs.ashbyhq.com/PostHog/db808740-242e-4a40-ad43-d41f26c049d7',
      location: 'Remote',
      secondaryLocations: [],
      isRemote: true,
      workplaceType: 'Remote',
      isListed: true,
      publishedAt: '2026-11-06T15:25:28.875+00:00',
      employmentType: 'FullTime',
      descriptionHtml: '<h2>About PostHog</h2><p>PostHog is your product’s context layer.</p>',
    },
    { token: 'posthog', name: 'PostHog' },
  )!;
  assert.equal(a.title, 'Technical Support Engineer');
  assert.equal(a.company, 'PostHog');
  assert.equal(a.remote, true);
  assert.equal(a.sourceJobId, 'posthog:db808740-242e-4a40-ad43-d41f26c049d7');
  assert.equal(ashbyJob({ id: 'h', title: 'Hidden', jobUrl: 'u', isListed: false }, { token: 't', name: 'T' }), undefined);

  const l = leverJob(
    {
      id: '08cc2f67-7c10-442b-85cb-323d6855a0fa',
      text: 'Chief Technology Officer',
      hostedUrl: 'https://jobs.lever.co/toptal/08cc2f67-7c10-442b-85cb-323d6855a0fa',
      createdAt: 1789416167876,
      workplaceType: 'remote',
      country: 'CA',
      categories: { commitment: 'Full-time', location: 'Canada, Europe, Central America, South America', allLocations: ['Canada, Europe, Central America, South America'] },
      description: '<div><h3>About Toptal</h3></div>',
      lists: [{ text: 'Requirements', content: '<li>10+ years</li>' }],
      additional: '',
    },
    { token: 'toptal', name: 'Toptal' },
  )!;
  assert.equal(l.remote, true);
  assert.equal(l.location, 'Canada, Europe, Central America, South America');
  assert.match(l.descriptionHtml, /<h3>Requirements<\/h3><ul><li>10\+ years<\/li><\/ul>/);
  assert.equal(l.postedAt?.getTime(), 1789416167876);
});

test('watchlist entries', () => {
  assert.deepEqual(parseWatchlist(['canonical', 'posthog=PostHog', ' bad token ', '']), [
    { token: 'canonical', name: 'Canonical' },
    { token: 'posthog', name: 'PostHog' },
  ]);
});
