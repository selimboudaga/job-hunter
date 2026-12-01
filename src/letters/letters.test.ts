import assert from 'node:assert/strict';
import { describe, test } from 'node:test';
import { proofBank } from '../scoring/validate.js';
import { buildLetters, detectBackend, escapeHtml, openingStack, sourcePhrase, splitSubject } from './build.js';
import { cleanJobTitle } from './title.js';
import type { LetterInput } from './types.js';

// ---------------------------------------------------------------- cleanJobTitle

describe('cleanJobTitle', () => {
  const cases: [string, string][] = [
    // real titles from the Sheet
    ['Développeur(se) Junior (H/F) – Débutant accepté – 800 DT/mois – 10h–19h | La Manouba', 'Développeur Junior'],
    ['Développeur Python (H/F) – Django, Flask, API REST, débutant accepté | Cité El Ghazala', 'Développeur Python'],
    ['Junior AI Developer (H/F) – LLM, NLP and Python | Aïn Zaghouan', 'Junior AI Developer'],
    ['Développeur Web FullStack (.NET) à Sousse', 'Développeur Web FullStack (.NET)'],
    ['Développeur (se) web', 'Développeur web'],
    ['Ingénieur(e) technico-commercial(e) IA (H/F) – avant-vente IA', 'Ingénieur technico-commercial IA'],
    ['des Développeurs Web', 'Développeur Web'],
    ['Frontend Engineer (m/f/x)', 'Frontend Engineer'],
    ['Software Engineer II, AI Experience (Remote Eligible)', 'Software Engineer II, AI Experience'],
    ['Backend Developer (NestJS)', 'Backend Developer (NestJS)'],
    ['Node.JS - Remote', 'Node.JS'],
    ['Full Stack Engineer – Payments', 'Full Stack Engineer – Payments'],
    // gender markers
    ['Software Engineer (m/w/d)', 'Software Engineer'],
    ['Software Engineer (w/m/d)', 'Software Engineer'],
    ['Software Engineer (f/m/d)', 'Software Engineer'],
    ['Software Engineer (m/f/d)', 'Software Engineer'],
    ['Développeur React (F/H)', 'Développeur React'],
    ['Développeur React ( h / f )', 'Développeur React'],
    ['Développeur React (H/F/X)', 'Développeur React'],
    ['Développeur React (F/H/X)', 'Développeur React'],
    ['Backend Engineer (all genders)', 'Backend Engineer'],
    ['Backend Engineer (gn)', 'Backend Engineer'],
    ['Développeur Full Stack H/F', 'Développeur Full Stack'],
    ['Software Engineer (m/w/d) Backend', 'Software Engineer Backend'],
    // inclusive endings
    ['Développeur·se React', 'Développeur React'],
    ['Ingénieur.e logiciel', 'Ingénieur logiciel'],
    ['Informaticien(ne)', 'Informaticien'],
    ['Développeur(euse) Angular', 'Développeur Angular'],
    ['Développeur-se mobile', 'Développeur mobile'],
    // suffixes / locations
    ['Développeur Full Stack – 100 % Télétravail', 'Développeur Full Stack'],
    ['Développeur React (Hybride)', 'Développeur React'],
    ['Backend Engineer (Remote)', 'Backend Engineer'],
    ['Développeur Java – CDI – Sousse', 'Développeur Java'],
    ['Développeur PHP – 2 à 3 ans d\'expérience', 'Développeur PHP'],
    ['Développeur Angular | Tunis', 'Développeur Angular'],
    ['Full Stack Developer — Fintech', 'Full Stack Developer – Fintech'],
    ['Software Engineer in Test', 'Software Engineer in Test'],
    ['Développeur React à Tunis – CDI', 'Développeur React'],
    ['Software Engineer in Tunis', 'Software Engineer'],
    // articles
    ['un Développeur Full Stack', 'Développeur Full Stack'],
    ["Recrutement d'une Développeuse React", 'Développeur React'],
    ['des Ingénieurs Logiciel', 'Ingénieur Logiciel'],
    // untouched / technical
    ['.NET Developer', '.NET Developer'],
    ['Back-end Developer', 'Back-end Developer'],
    ['  Junior   Frontend   Engineer  ', 'Junior Frontend Engineer'],
  ];
  for (const [raw, expected] of cases) {
    test(`${raw} -> ${expected}`, () => assert.equal(cleanJobTitle(raw, 'fr'), expected));
  }

  test('never returns an empty string for a non-empty title', () => {
    assert.equal(cleanJobTitle('(H/F)', 'fr'), '(H/F)');
    assert.equal(cleanJobTitle('Remote', 'en'), 'Remote');
    assert.equal(cleanJobTitle('– | –', 'en'), '– | –');
    assert.equal(cleanJobTitle('', 'en'), '');
  });
});

// ---------------------------------------------------------------- helpers

describe('helpers', () => {
  test('sourcePhrase uses display names, empty when the publisher is unknown', () => {
    assert.equal(sourcePhrase('RemoteOK', 'en'), ', published on Remote OK');
    assert.equal(sourcePhrase('TunisieTravail', 'fr'), ' (offre publiée sur Tunisie Travail)');
    assert.equal(sourcePhrase('WeWorkRemotely', 'en'), ', published on We Work Remotely');
    for (const s of ['JSearch', 'GmailAlert', 'Manual', 'Greenhouse', 'Lever', 'Ashby', 'Whatever']) assert.equal(sourcePhrase(s, 'en'), '');
  });

  test('opening_stack: default NestJS, else the first CV backend in priority order', () => {
    assert.equal(openingStack('Full Stack Developer', 'React and TypeScript', 'en'), 'NestJS and React');
    assert.equal(openingStack('Développeur Node.js', '', 'fr'), 'Node.js et React');
    assert.equal(openingStack('Backend', 'We use NestJS and Spring Boot', 'en'), 'NestJS and React');
    assert.equal(openingStack('Backend', 'Stack: Flask, FastAPI, Spring Boot', 'en'), 'Spring Boot and React');
    assert.equal(openingStack('Backend', 'FastAPI + Flask', 'en'), 'FastAPI and React');
    assert.equal(openingStack('Développeur Web FullStack (.NET)', '', 'fr'), '.NET et React');
    assert.equal(openingStack('Dev', 'ASP.NET Core MVC', 'en'), '.NET and React');
    assert.equal(openingStack('Dev', 'Python with Flask', 'en'), 'Flask and React');
    assert.equal(detectBackend('Node/React developer'), 'Node.js');
    assert.equal(detectBackend('manage cluster nodes'), 'NestJS');
    assert.equal(detectBackend('visit example.net for details'), 'NestJS');
    assert.equal(detectBackend('nodejs, express'), 'Node.js');
  });

  test('splitSubject removes the Subject:/Objet : prefix', () => {
    assert.deepEqual(splitSubject('Subject: Hello: world\n\nBody'), { subject: 'Hello: world', body: 'Body' });
    assert.deepEqual(splitSubject('Objet : Candidature\r\n\r\nCorps\r\n'), { subject: 'Candidature', body: 'Corps' });
  });

  test('escapeHtml matches Python html.escape', () => {
    assert.equal(escapeHtml(`<a href="x">J'ai & co</a>`), '&lt;a href=&quot;x&quot;&gt;J&#x27;ai &amp; co&lt;/a&gt;');
  });
});

// ---------------------------------------------------------------- buildLetters

const contact = { phone: '+216 93 390 222', email: 'selim8boudaga@gmail.com', linkedinUrl: 'linkedin.com/in/selim-boudagga' };

const enInput = (over: Partial<LetterInput> = {}): LetterInput => ({
  job: {
    id: 'job-en',
    title: 'Junior Full-Stack Engineer (m/f/d) - Remote',
    company: 'Northwind Software',
    source: 'Remotive',
    work_mode: 'Remote',
    city: '',
    location_raw: 'Worldwide',
    description: 'We are looking for a junior engineer to join our team. You will build Node.js services and React interfaces for our customers.',
    language: 'en',
  },
  slots: {
    fit_focus: 'the development of TypeScript services in production',
    proof_1_id: 'winourent_saas',
    proof_2_id: 'eps_tracking_tool',
    greeting: 'Dear Hiring Manager,',
    salutation: 'Madame, Monsieur', // must be ignored in EN
  },
  contact,
  attachCoverLetter: false,
  ...over,
});

const frInput = (over: Partial<LetterInput> = {}): LetterInput => ({
  job: {
    id: 'job-fr',
    title: 'Développeur(se) Full Stack Junior (H/F) – Débutant accepté | Sousse',
    company: 'Acme Tunisie',
    source: 'Tanitjobs',
    work_mode: 'On-site',
    city: 'Sousse',
    location_raw: 'Sousse, Tunisie',
    description: 'Nous recherchons un développeur NestJS / React pour rejoindre notre équipe à Sousse. Vous travaillerez sur des applications web avec une équipe produit.',
    language: 'fr',
  },
  slots: {
    fit_focus: 'le développement de services TypeScript en production',
    proof_1_id: 'ai_assistant',
    proof_2_id: 'proxym_ai_frontend',
    greeting: 'Madame, Monsieur,',
    salutation: 'Madame, Monsieur',
  },
  contact,
  attachCoverLetter: true,
  ...over,
});

const proof = (id: string, lang: 'en' | 'fr'): string => {
  const p = proofBank().find((x) => x.id === id);
  assert.ok(p, id);
  return p[lang];
};

describe('buildLetters EN', () => {
  const out = buildLetters(enInput());

  test('all checks pass', () => assert.deepEqual(out.checks, { ok: true, failures: [] }));

  test('subjects and title', () => {
    assert.equal(out.lang, 'en');
    assert.equal(out.jobTitle, 'Junior Full-Stack Engineer');
    assert.equal(out.emailSubject, 'Application for the Junior Full-Stack Engineer position – Selim Boudagga');
    assert.equal(out.coverLetterSubject, 'Application for the Junior Full-Stack Engineer position');
  });

  test('no placeholder left', () => {
    for (const t of [out.emailSubject, out.emailBody, out.coverLetterText, out.coverLetterHtml]) assert.doesNotMatch(t, /\{\{|\}\}/);
  });

  test('email body: fixed text with code values', () => {
    assert.ok(out.emailBody.startsWith('Dear Hiring Manager,\n\nI am pleased to submit my application for the Junior Full-Stack Engineer position at Northwind Software, published on Remotive.'));
    assert.ok(out.emailBody.includes('I am a software engineer based in Sousse, Tunisia (UTC+1), graduated from ISSAT Sousse in 2026, with hands-on experience in Node.js and React.'));
    assert.ok(out.emailBody.includes(`During my final-year internship at Celestial Wave Digital, ${proof('winourent_saas', 'en')}`));
    assert.ok(out.emailBody.includes('Please find my CV attached. I am available immediately'));
    assert.ok(out.emailBody.endsWith('Kind regards,\nSelim Boudagga\n+216 93 390 222\nlinkedin.com/in/selim-boudagga'));
    assert.ok(!out.emailBody.includes(proof('eps_tracking_tool', 'en')), 'the email has only proof_1');
  });

  test('cover letter text: both proofs verbatim, fit_focus, no salutation slot', () => {
    assert.ok(out.coverLetterText.startsWith('Dear Hiring Manager,\n\n'));
    assert.ok(out.coverLetterText.includes(`${proof('winourent_saas', 'en')} ${proof('eps_tracking_tool', 'en')}`));
    assert.ok(out.coverLetterText.includes('particularly to the development of TypeScript services in production.'));
    assert.ok(out.coverLetterText.endsWith('Kind regards,\nSelim Boudagga'));
    assert.ok(!out.coverLetterText.includes('Madame'));
  });

  test('cover letter HTML: page vars, escaped paragraphs, relative assets', () => {
    const h = out.coverLetterHtml;
    assert.ok(h.includes('<html lang="en">'));
    assert.ok(h.includes('<title>Selim Boudagga – Northwind Software</title>'));
    assert.ok(h.includes('<div class="headline">Full-Stack Software Engineer</div>'));
    assert.ok(h.includes('<span>Sousse, Tunisia</span>'));
    assert.ok(h.includes('<a href="mailto:selim8boudaga@gmail.com">selim8boudaga@gmail.com</a>'));
    assert.ok(h.includes('<a href="https://linkedin.com/in/selim-boudagga">linkedin.com/in/selim-boudagga</a>'));
    assert.ok(h.includes('<p class="subject">Application for the Junior Full-Stack Engineer position</p>'));
    assert.ok(h.includes('<p>Dear Hiring Manager,</p><p>I am pleased'));
    assert.ok(h.includes('<p>Kind regards,</p>\n      <p class="sign">Selim Boudagga</p>'));
    assert.ok(h.includes('url("fonts/source-serif-4-latin-400-normal.woff2")'));
    assert.ok(!h.includes('<base'));
  });

  test('on-site wording, no source phrase for JSearch, cover-letter phrase toggles', () => {
    const o = buildLetters(enInput({ job: { ...enInput().job, work_mode: 'Hybrid', source: 'JSearch' }, attachCoverLetter: true }));
    assert.ok(o.emailBody.includes('position at Northwind Software. I am a software engineer based in Sousse, graduated'));
    assert.ok(o.emailBody.includes('Please find my CV and cover letter attached.'));
    assert.equal(o.checks.ok, true, o.checks.failures.join('; '));
  });

  test('https:// in the LinkedIn config does not double the scheme in the PDF', () => {
    const o = buildLetters(enInput({ contact: { ...contact, linkedinUrl: 'https://www.linkedin.com/in/selim-boudagga' } }));
    assert.ok(o.coverLetterHtml.includes('href="https://www.linkedin.com/in/selim-boudagga"'));
    assert.ok(o.emailBody.endsWith('https://www.linkedin.com/in/selim-boudagga'));
  });

  test('values are HTML-escaped in the page', () => {
    const o = buildLetters(enInput({ job: { ...enInput().job, company: 'R&D <Labs>' } }));
    assert.ok(o.coverLetterHtml.includes('R&amp;D &lt;Labs&gt;'));
    assert.ok(!o.coverLetterHtml.includes('<Labs>'));
    assert.ok(o.coverLetterText.includes('R&D <Labs>'));
  });
});

describe('buildLetters FR', () => {
  const out = buildLetters(frInput());

  test('all checks pass', () => assert.deepEqual(out.checks, { ok: true, failures: [] }));

  test('subjects and title', () => {
    assert.equal(out.jobTitle, 'Développeur Full Stack Junior');
    assert.equal(out.emailSubject, 'Candidature au poste de Développeur Full Stack Junior – Selim Boudagga');
    assert.equal(out.coverLetterSubject, 'Candidature au poste de Développeur Full Stack Junior');
  });

  test('no placeholder left', () => {
    for (const t of [out.emailSubject, out.emailBody, out.coverLetterText, out.coverLetterHtml]) assert.doesNotMatch(t, /\{\{|\}\}/);
  });

  test('email body', () => {
    assert.ok(out.emailBody.startsWith('Madame, Monsieur,\n\nJ\'ai le plaisir de vous adresser ma candidature au poste de Développeur Full Stack Junior chez Acme Tunisie (offre publiée sur Tanitjobs).'));
    assert.ok(out.emailBody.includes('Ingénieur logiciel basé à Sousse, diplômé de l\'ISSAT Sousse en 2026, je dispose d\'une expérience concrète avec NestJS et React.'));
    assert.ok(out.emailBody.includes(`Lors de mon stage de fin d'études chez Celestial Wave Digital, ${proof('ai_assistant', 'fr')}`));
    assert.ok(out.emailBody.includes('Vous trouverez ci-joint mon CV ainsi que ma lettre de motivation. Disponible immédiatement,'));
    assert.ok(out.emailBody.endsWith('Bien cordialement,\nSelim Boudagga\n+216 93 390 222\nlinkedin.com/in/selim-boudagga'));
  });

  test('cover letter text: proofs verbatim, salutation in the closing', () => {
    assert.ok(out.coverLetterText.includes(`${proof('ai_assistant', 'fr')} ${proof('proxym_ai_frontend', 'fr')}`));
    assert.ok(out.coverLetterText.includes('notamment sur le développement de services TypeScript en production.'));
    assert.ok(out.coverLetterText.includes("Je vous prie d'agréer, Madame, Monsieur, l'expression de mes salutations distinguées.\nSelim Boudagga"));
  });

  test('HTML in French', () => {
    assert.ok(out.coverLetterHtml.includes('<html lang="fr">'));
    assert.ok(out.coverLetterHtml.includes('<div class="headline">Ingénieur logiciel Full-Stack</div>'));
    assert.ok(out.coverLetterHtml.includes('<span>Sousse, Tunisie</span>'));
    assert.ok(out.coverLetterHtml.includes('<p class="subject">Candidature au poste de Développeur Full Stack Junior</p>'));
    assert.ok(out.coverLetterHtml.includes('J&#x27;ai le plaisir'));
  });

  test('remote FR wording and no cover-letter phrase', () => {
    const o = buildLetters(frInput({ job: { ...frInput().job, work_mode: 'Remote' }, attachCoverLetter: false }));
    assert.ok(o.emailBody.includes('Ingénieur logiciel basé à Sousse (UTC+1), diplômé'));
    assert.ok(o.emailBody.includes('Vous trouverez ci-joint mon CV. Disponible'));
  });

  test('personalized greeting with matching salutation passes', () => {
    const o = buildLetters(frInput({ slots: { ...frInput().slots, greeting: 'Madame Ben Salah,', salutation: 'Madame' } }));
    assert.equal(o.checks.ok, true, o.checks.failures.join('; '));
    assert.ok(o.coverLetterText.includes("Je vous prie d'agréer, Madame, l'expression"));
  });
});

describe('buildLetters checks fail on purpose', () => {
  const failuresOf = (input: LetterInput): string[] => {
    const o = buildLetters(input);
    assert.equal(o.checks.ok, false);
    return o.checks.failures;
  };
  const has = (failures: string[], re: RegExp) => assert.ok(failures.some((f) => re.test(f)), failures.join(' | '));

  test('blank fit_focus', () => has(failuresOf(enInput({ slots: { ...enInput().slots, fit_focus: '' } })), /fit_focus is empty/));
  test('fit_focus too short / too long', () => {
    has(failuresOf(enInput({ slots: { ...enInput().slots, fit_focus: 'TypeScript services' } })), /fit_focus has 2 words/);
    has(failuresOf(enInput({ slots: { ...enInput().slots, fit_focus: 'a b c d e f g h i j k l m' } })), /fit_focus has 13 words/);
  });
  test('wrong proof type and unknown proof id (no crash)', () => {
    has(failuresOf(enInput({ slots: { ...enInput().slots, proof_1_id: 'eps_tracking_tool' } })), /proof_1_id "eps_tracking_tool" has type other/);
    has(failuresOf(enInput({ slots: { ...enInput().slots, proof_2_id: 'winourent_saas' } })), /proof_2_id "winourent_saas" has type internship_final/);
    has(failuresOf(frInput({ slots: { ...frInput().slots, proof_2_id: 'nope' } })), /proof_2_id "nope" is not in proof_bank/);
  });
  test('banned phrase injected via fit_focus or greeting', () => {
    has(failuresOf(enInput({ slots: { ...enInput().slots, fit_focus: 'the delivery of innovative TypeScript services in production' } })), /banned phrase "innovative"/);
    has(failuresOf(enInput({ slots: { ...enInput().slots, greeting: 'Dear passionate team,' } })), /banned phrase "passionate"/);
    has(failuresOf(frInput({ slots: { ...frInput().slots, fit_focus: 'le développement dynamique de services TypeScript' } })), /banned phrase "dynamique"/);
  });
  test('banned words in the company name or title are not Selim\'s wording', () => {
    const o = buildLetters(enInput({ job: { ...enInput().job, company: 'Dynamic Innovative Labs' } }));
    assert.equal(o.checks.ok, true, o.checks.failures.join('; '));
  });
  test('EN greeting on a FR letter', () => {
    const f = failuresOf(frInput({ slots: { ...frInput().slots, greeting: 'Dear Hiring Manager,' } }));
    has(f, /greeting "Dear Hiring Manager," is not a FR greeting/);
  });
  test('FR greeting on an EN letter', () => has(failuresOf(enInput({ slots: { ...enInput().slots, greeting: 'Madame, Monsieur,' } })), /not a EN greeting/));
  test('FR salutation missing or inconsistent', () => {
    has(failuresOf(frInput({ slots: { ...frInput().slots, salutation: '' } })), /salutation "" must be/);
    has(failuresOf(frInput({ slots: { ...frInput().slots, greeting: 'Monsieur Trabelsi,', salutation: 'Madame' } })), /does not match greeting/);
  });
  test('fit_focus in the other language', () => {
    has(failuresOf(enInput({ slots: { ...enInput().slots, fit_focus: 'le développement des services pour la plateforme et les clients' } })), /fit_focus looks FR in a EN letter/);
    has(failuresOf(frInput({ slots: { ...frInput().slots, fit_focus: 'the development of services for the team and the clients' } })), /fit_focus looks EN in a FR letter/);
  });
  test('posting language differs from the letter language', () => {
    has(failuresOf(enInput({ job: { ...frInput().job, language: 'en' } })), /posting looks FR but the letter is EN/);
  });
  test('missing contact', () => {
    const f = failuresOf(enInput({ contact: { phone: '', email: '', linkedinUrl: ' ' } }));
    has(f, /contact phone is empty/);
    has(f, /contact email is empty/);
    has(f, /contact LinkedIn URL is empty/);
  });
  test('missing company and title', () => {
    const f = failuresOf(enInput({ job: { ...enInput().job, company: '', title: '' } }));
    has(f, /company is empty/);
    has(f, /job title is empty/);
  });
  test('placeholder smuggled through a value is caught', () => {
    has(failuresOf(enInput({ slots: { ...enInput().slots, greeting: 'Dear {{name}},' } })), /unfilled placeholder left in email body/);
  });
});
