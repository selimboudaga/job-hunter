import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parseSearch, pickSearches } from '../collectors/jsearch.js';
import type { RawJob } from '../collectors/types.js';
import { termMatcher } from '../lib/text.js';
import { toTunisIso } from '../lib/time.js';
import { AppConfig } from '../sheet/config.js';
import { buildFilter } from './filter.js';
import { companyKey, detectLanguage, normalize, remoteEligibility, requiredYears, roleCategory, seniority, workMode } from './normalize.js';

const raw = (over: Partial<RawJob>): RawJob => ({
  source: 'Jobicy',
  sourceJobId: '1',
  url: 'https://example.com/job',
  title: 'Full Stack Developer',
  company: 'Acme',
  location: 'Anywhere',
  remote: true,
  descriptionHtml: '<p>We are looking for a developer to join our team. You will work with React, Node.js and TypeScript on our product.</p>',
  ...over,
});
const filter = buildFilter(new AppConfig(new Map()));
const reason = (over: Partial<RawJob>) => filter(normalize(raw(over)));

test('whole-word matching', () => {
  const m = termMatcher(['intern', 'sr.', '5+ years', 'développeur']);
  assert.equal(m('Software Engineer Intern'), 'intern');
  assert.equal(m('International Payments Engineer'), undefined);
  assert.equal(m('Sr. Backend Engineer'), 'sr.');
  assert.equal(m('Developpeur React'), 'developpeur'); // accent-insensitive
  assert.equal(m('needs 5+ years'), '5+ years');
  const dev = termMatcher(['développeur', 'engineer']);
  assert.equal(dev('recrute des Développeurs Web'), 'developpeur'); // plurals count
  assert.equal(dev('Software Engineers'), 'engineer');
  assert.equal(dev('Engineering Manager'), undefined); // a different word, not a plural
});

test('Tunis time', () => {
  assert.equal(toTunisIso(new Date('2026-07-01T10:00:00Z')), '2026-07-01T11:00:00+01:00'); // no DST in summer
});

test('company key', () => {
  assert.equal(companyKey('TRM Labs, Inc.'), companyKey('trm labs'));
  assert.equal(companyKey('Proxym-IT SARL'), 'proxymit');
});

test('remote eligibility', () => {
  assert.equal(remoteEligibility('Anywhere in the World'), 'Worldwide');
  assert.equal(remoteEligibility('USA Only'), 'US-only');
  assert.equal(remoteEligibility('US, Canada'), 'US-only');
  assert.equal(remoteEligibility('Europe, EMEA, Germany, European timezones'), 'EMEA');
  assert.equal(remoteEligibility('UK'), 'EU-only');
  assert.equal(remoteEligibility('Singapore'), 'Restricted');
  assert.equal(remoteEligibility('LATAM'), 'Restricted');
  assert.equal(remoteEligibility('UTC-5 to UTC-8'), 'Unknown');
  assert.equal(remoteEligibility('Remote'), 'Unknown');
  assert.equal(remoteEligibility('Africa, Europe'), 'Tunisia');
  assert.equal(remoteEligibility('', []), 'Worldwide');
  assert.equal(remoteEligibility('', ['France', 'Tunisia']), 'Tunisia');
  assert.equal(remoteEligibility('', ['United States']), 'US-only');
  assert.equal(remoteEligibility('', ['Nigeria']), 'Restricted');
  assert.equal(remoteEligibility('', ['Spain']), 'EU-only');
  assert.equal(remoteEligibility('', ['Morocco', 'Egypt', 'France']), 'MENA');
  assert.equal(remoteEligibility('Egypt'), 'MENA');
  assert.equal(remoteEligibility('Middle East, Europe'), 'MENA');
  assert.equal(remoteEligibility('', ['United Kingdom', 'Poland']), 'EU-only');
});

test('work mode', () => {
  assert.equal(workMode({ remote: true, location: '' }), 'Remote');
  assert.equal(workMode({ remote: false, location: 'Berlin, Germany' }), 'On-site');
  assert.equal(workMode({ remote: undefined, location: 'Sousse (Hybride)' }), 'Hybrid');
  assert.equal(workMode({ remote: undefined, location: 'Télétravail' }), 'Remote');
  assert.equal(workMode({ remote: undefined, location: 'Tunis', title: 'Développeur WordPress Junior – 100 % Télétravail' }), 'Remote');
  assert.equal(workMode({ remote: undefined, location: 'Tunis', title: 'Développeur React (Hybride)' }), 'Hybrid');
});

test('seniority, role, years, language', () => {
  assert.equal(seniority('Junior Full Stack Developer'), 'Junior');
  assert.equal(seniority('Backend Engineer', 'Senior'), 'Senior');
  assert.equal(seniority('Lead Full Stack Developer'), 'Unknown'); // ambiguous: the AI decides
  assert.equal(seniority('Staff Engineer'), 'Senior');
  assert.equal(seniority('Software Engineer', '', 'Internship'), 'Intern');
  assert.equal(seniority('Développeur Stagiaire'), 'Intern');
  assert.equal(roleCategory('Full-Stack AI Engineer'), 'Full-Stack');
  assert.equal(roleCategory('LLM Application Engineer'), 'AI/LLM');
  assert.equal(roleCategory('Node.js Developer'), 'Backend');
  assert.equal(requiredYears('You have 5+ years of professional experience'), 5);
  assert.equal(requiredYears('3-5 years of experience with React'), 3);
  assert.equal(requiredYears("Expérience : 2 à 5 ans d'expérience en Python"), 2); // range: the minimum counts
  assert.equal(requiredYears('2 to 5 years of experience'), 2);
  assert.equal(requiredYears('between 2 and 5 years experience'), 2);
  assert.equal(requiredYears("Au moins 2 ans d'expérience en développement"), 2);
  assert.equal(requiredYears('Founded 10 years ago'), undefined);
  assert.equal(detectLanguage('Nous recherchons un développeur pour notre équipe avec des compétences en React et Node'), 'fr');
  assert.equal(detectLanguage('Wir suchen einen Entwickler für unser Team und die Entwicklung mit React und der Cloud'), 'other');
});

test('JSearch rotation (details in src/collectors/jsearch.test.ts)', () => {
  assert.deepEqual(parseSearch('junior full stack developer @ AE'), { query: 'junior full stack developer', country: 'ae', remote: false });
  // remote searches use the Tunisian index (JSearch's default country is the US)
  assert.deepEqual(parseSearch('junior ai engineer @ remote'), { query: 'junior ai engineer', country: 'tn', remote: true });
  const all = ['a', 'b', 'c'].map((q) => ({ query: q, country: 'tn', remote: false }));
  // 4 per day = 1 per run: the 06:17, 11:17, 15:17, 19:17 (Tunis) runs take the next search each
  const seen = ['05:17', '10:17', '14:17', '18:17'].map((hm) => pickSearches(all, 4, new Date(`2026-12-10T${hm}:00Z`))[0]!.query);
  assert.equal(new Set(seen).size, 3);
  assert.equal(seen[0], seen[3]);
  assert.equal(pickSearches(all, 0, new Date()).length, 0);
});

test('filter decisions', () => {
  assert.equal(reason({}), undefined);
  assert.match(reason({ title: 'Senior Full Stack Developer' })!, /senior/);
  assert.match(reason({ title: 'Sr Java Microservices Developer' })!, /"sr"/); // Workable, 2026-12-03
  assert.equal(reason({ title: 'SRE-minded Backend Developer' }), undefined); // "sr" only as a whole word
  assert.equal(reason({ title: 'Lead Full Stack Developer' }), undefined); // judged by the AI from the description
  assert.equal(reason({ title: 'Backend Engineer', seniorityHint: 'Senior' }), undefined); // site label alone: AI decides
  assert.equal(reason({ title: 'Tech Lead' }), undefined);
  assert.equal(reason({ title: 'Software Engineer', descriptionHtml: '<p>We build our backend with Java and Spring Boot for the team.</p>' }), undefined);
  assert.equal(reason({ location: 'Morocco, Egypt' }), undefined); // MENA: kept for the AI
  const noStack = '<p>Nous recherchons une personne motivée pour rejoindre notre équipe à Sousse.</p>';
  assert.equal(reason({ title: 'Développeur(se) Junior (H/F) – Débutant accepté', descriptionHtml: noStack }), undefined); // clearly dev
  assert.equal(reason({ title: 'Développeur WordPress Junior', descriptionHtml: noStack }), undefined);
  assert.match(reason({ title: 'Ingénieur Hydraulique', descriptionHtml: noStack })!, /none of your stack/); // vague title still needs the stack
  const frenchWords = '<p>En vue de renforcer notre équipe, livraison express sur le chantier au printemps.</p>';
  assert.match(reason({ title: 'Ingénieur en plomberie', descriptionHtml: frenchWords })!, /none of your stack/); // "vue"/"express" are French words
  assert.equal(reason({ title: 'Ingénieur Logiciel', descriptionHtml: '<p>Stack : Vue.js et Express.js</p>' }), undefined);
  assert.equal(reason({ title: 'Développeur(se) Mobile Junior – React Native / Flutter' }), undefined); // mobile: AI decides
  assert.equal(reason({ title: 'Ingénieur DevOps' }), undefined);
  assert.match(reason({ title: 'Architecte d’Intérieur – Business Developer' })!, /business developer/);
  assert.match(reason({ title: 'iOS Developer' })!, /ios/);
  assert.equal(normalize(raw({ title: 'Functional &#38; System Integration Developer' })).title, 'Functional & System Integration Developer');
  assert.equal(reason({ title: 'Full Stack Developer / Technical Architect' }), undefined);
  assert.match(reason({ title: 'Account Manager' })!, /not a development job/);
  assert.match(reason({ title: 'Lead Developer', descriptionHtml: '<p>You have 7+ years of experience with React and Node for the team.</p>' })!, /7\+ years/);
  assert.match(reason({ title: 'Full Stack Developer Intern' })!, /intern/);
  assert.match(reason({ title: 'Stage PFE Développeur React' })!, /stage/);
  assert.equal(reason({ title: 'Full Stack Engineer, International Team' }), undefined); // "intern" is not a word here
  assert.match(reason({ title: 'QA Engineer' })!, /role outside/);
  assert.equal(reason({ title: 'Full-Stack Developer (Web & Mobile)' }), undefined); // core role wins over "mobile"
  assert.match(reason({ title: 'Account Executive' })!, /not a development job/);
  assert.equal(reason({ title: 'Node + React + Nest.JS' }), undefined); // stack-only title
  assert.equal(reason({ title: 'Node.JS - Remote' }), undefined);
  assert.match(reason({ location: 'USA Only' })!, /US-only/);
  assert.match(reason({ location: 'Singapore' })!, /Restricted/);
  assert.equal(reason({ location: 'EMEA' }), undefined);
  // abroad = remote only (default onsite_anywhere = FALSE); anywhere in Tunisia is fine
  assert.match(reason({ remote: false, location: 'Dubai, United Arab Emirates' })!, /on-site in Dubai/);
  assert.match(reason({ remote: false, location: 'Berlin, Germany' })!, /on-site in Berlin/);
  assert.match(reason({ remote: undefined, location: 'Casablanca, Maroc (Hybride)' })!, /hybrid in Casablanca/);
  assert.equal(reason({ remote: false, location: 'Monastir' }), undefined);
  assert.equal(reason({ remote: false, location: 'Sfax, Sfax, Tunisie' }), undefined);
  assert.equal(reason({ remote: false, location: 'Technopole El Gazala, Ariana, Tunisie' }), undefined);
  assert.equal(reason({ remote: false, location: 'Bizerte Nord, Bizerte, Tunisia' }), undefined);
  assert.equal(reason({ location: 'Anywhere in the World' }), undefined); // remote from abroad: kept
  assert.equal(reason({ remote: false, location: '' }), undefined); // unknown location: the AI judges
  assert.equal(reason({ remote: undefined, location: 'Hybrid' }), undefined); // only a mode, no place
  const anywhere = buildFilter(new AppConfig(new Map([['onsite_anywhere', 'TRUE']])));
  assert.equal(anywhere(normalize(raw({ remote: false, location: 'Berlin, Germany' }))), undefined); // switch still works
  assert.match(reason({ location: 'India' })!, /Restricted/); // remote, residents of far countries only
  assert.equal(reason({ location: 'Qatar' }), undefined); // remote open to the Gulf: MENA, kept
  assert.equal(reason({ remote: false, location: 'Sousse, Tunisie' }), undefined);
  assert.equal(reason({ remote: false, location: 'Tunis' }), undefined); // kept, scored lower later
  assert.match(reason({ descriptionHtml: '<p>We need a developer with 6+ years of experience in Go and Rust for our team.</p>' })!, /none of your stack|6\+ years/);
  assert.match(reason({ descriptionHtml: '<p>We need a developer with 6+ years of experience in React and the team.</p>' })!, /6\+ years/);
  assert.match(reason({ descriptionHtml: '<p>Wir suchen einen Entwickler für unser Team und die Entwicklung mit React und der Cloud.</p>' })!, /not in English or French/);
});
