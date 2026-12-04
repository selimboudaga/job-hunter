/**
 * The usual questions of an application form, used when the real form cannot be read (login wall, JavaScript,
 * captcha: LinkedIn Easy Apply, Tanitjobs, Keejob, Workday, Ashby…). Tuned per site type and posting language.
 */
import { fold } from '../lib/text.js';
import type { FormField, FormJob } from './types.js';

const TUNISIAN_BOARDS = new Set(['tanitjobs', 'keejob', 'tunisietravail', 'emploitic']);
const TUNISIA_RE = /\b(tunisi\w*|tunis|sousse|monastir|sfax|ariana|manouba|ben arous|nabeul|bizerte|gabes|kairouan|mahdia|hammamet|la marsa|lac|charguia|ghazala|soukra)\b/;

/** The job is done in Tunisia (on-site, hybrid, or a Tunisian employer). */
export function isLocalJob(job: FormJob): boolean {
  if (['Tanitjobs', 'Keejob', 'TunisieTravail'].includes(job.source)) return true;
  const where = fold(`${job.city} ${job.locationRaw}`);
  if (TUNISIA_RE.test(where)) return true;
  return job.remoteEligibility === 'Tunisia' && job.workMode !== 'Remote';
}

/** Technologies a form may ask "years of experience with X" about, with their display name. */
const TECHS: Array<[string, RegExp]> = [
  ['React', /\breact(\.js|js)?\b/],
  ['Node.js', /\bnode(\.js|js)?\b/],
  ['NestJS', /\bnest(\.js|js)\b/],
  ['TypeScript', /\btypescript\b/],
  ['JavaScript', /\bjavascript\b/],
  ['Next.js', /\bnext\.?js\b/],
  ['Python', /\bpython\b/],
  ['Django', /\bdjango\b/],
  ['FastAPI', /\bfastapi\b/],
  ['Java', /\bjava\b(?!script)/],
  ['Spring Boot', /\bspring\b/],
  ['.NET', /(^|[^a-z])\.net\b|\basp\.net\b|\bc#/],
  ['PHP', /\bphp\b|\blaravel\b|\bsymfony\b/],
  ['Angular', /\bangular\b/],
  ['Vue.js', /\bvue(\.js|js)?\b/],
  ['SQL', /\bsql\b|\bpostgres(ql)?\b|\bmysql\b/],
  ['MongoDB', /\bmongo(db)?\b/],
  ['Docker', /\bdocker\b/],
  ['AWS', /\baws\b/],
  ['LLM / generative AI', /\bllms?\b|\bgenai\b|generative ai|\brag\b|\bopenai\b/],
  ['Go', /\bgolang\b/],
];

/** Up to `max` technologies the posting is mostly about (title hits count triple). */
export function mainTechs(job: Pick<FormJob, 'title' | 'description'>, max = 3): string[] {
  const title = fold(job.title);
  const desc = fold(job.description.slice(0, 8000));
  const scored = TECHS.map(([name, re]) => {
    const g = new RegExp(re.source, 'g');
    return { name, n: (title.match(g)?.length ?? 0) * 3 + (desc.match(g)?.length ?? 0) };
  })
    .filter((t) => t.n > 0)
    .sort((a, b) => b.n - a.n);
  // "JavaScript" next to "TypeScript" adds nothing
  const names = scored.map((t) => t.name);
  return names.filter((n) => !(n === 'JavaScript' && names.includes('TypeScript'))).slice(0, max);
}

const f = (label: string, kind: FormField['kind'], required: boolean, options?: string[]): FormField => ({
  label,
  kind,
  required,
  ...(options ? { options } : {}),
});

/** The usual questions for `site` ('linkedin', 'tanitjobs', 'ashby', 'himalayas'…; '' = unknown). */
export function standardFields(job: FormJob, site: string): FormField[] {
  const local = isLocalJob(job);
  const onsite = job.workMode !== 'Remote';
  const where = job.city.trim() || job.locationRaw.split(',')[0]!.trim();
  const techs = mainTechs(job, site === 'linkedin' ? 3 : 2);

  if (job.language === 'fr') {
    const yesNo = ['Oui', 'Non'];
    return [
      f('Prénom', 'text', true),
      f('Nom', 'text', true),
      f('E-mail', 'text', true),
      f('Téléphone', 'text', true),
      f('Ville de résidence', 'text', true),
      f('CV', 'file', true),
      f('Lettre de motivation', 'file', false),
      f("Niveau d'études / diplôme", 'text', true),
      f("Années d'expérience", 'number', true),
      ...techs.map((t) => f(`Années d'expérience en ${t}`, 'number', false)),
      f('Langues', 'text', false),
      ...(onsite && where ? [f(`Êtes-vous disponible pour travailler sur site à ${where} ?`, 'choice', false, yesNo)] : []),
      ...(!local
        ? [
            f(`Êtes-vous autorisé à travailler dans le pays du poste ?`, 'choice', true, yesNo),
            f('Avez-vous besoin d’un visa ou d’un parrainage ?', 'choice', true, yesNo),
            f('Êtes-vous prêt à déménager ?', 'choice', false, yesNo),
          ]
        : []),
      f('Disponibilité / préavis', 'text', true),
      f('Prétentions salariales', 'text', false),
      f(`Pourquoi souhaitez-vous rejoindre ${job.company} ?`, 'long', false),
      f('Présentez-vous en quelques lignes', 'long', false),
      f('Profil LinkedIn', 'link', false),
      f('GitHub', 'link', false),
      ...(TUNISIAN_BOARDS.has(site) ? [] : [f('Comment avez-vous connu cette offre ?', 'text', false)]),
    ];
  }

  const yesNo = ['Yes', 'No'];
  return [
    f('First name', 'text', true),
    f('Last name', 'text', true),
    f('Email', 'text', true),
    f('Phone', 'text', true),
    f('Current location', 'text', true),
    f('Resume/CV', 'file', true),
    f('Cover letter', 'file', false),
    f('LinkedIn profile', 'link', false),
    f('GitHub', 'link', false),
    ...(!local
      ? [
          f('Are you legally authorized to work in the country where this job is based?', 'choice', true, yesNo),
          f('Will you now or in the future require visa sponsorship?', 'choice', true, yesNo),
          f('Are you willing to relocate?', 'choice', false, yesNo),
          f('What time zone are you in?', 'text', false),
        ]
      : []),
    ...(local && onsite && where ? [f(`Are you comfortable working on-site in ${where}?`, 'choice', false, yesNo)] : []),
    f('How many years of work experience do you have?', 'number', true),
    ...techs.map((t) => f(`How many years of experience do you have with ${t}?`, 'number', site === 'linkedin')),
    f('Notice period / when can you start?', 'text', true),
    f('Salary expectation', 'text', false),
    f(`Why do you want to work at ${job.company}?`, 'long', false),
    f('Tell us about yourself', 'long', false),
    f('Highest level of education', 'text', false),
    f('How did you hear about this job?', 'text', false),
  ];
}
