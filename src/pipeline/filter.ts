import { fold, termMatcher } from '../lib/text.js';
import type { AppConfig } from '../sheet/config.js';
import type { NormalizedJob } from './normalize.js';

/** Titles naming one of your target roles are never rejected by role_reject (e.g. "Full-Stack Developer (Web & Mobile)"). */
const CORE_ROLE = termMatcher(['full stack', 'fullstack', 'full-stack', 'backend', 'back-end', 'frontend', 'front-end', 'web']);

/**
 * Titles that are clearly a developer job: they skip the stack-keyword check (the AI judges the stack).
 * Many local postings ("Développeur(se) Junior – débutant accepté") name no technology at all.
 */
const CLEARLY_DEV = termMatcher([
  'developer', 'developpeur', 'développeur', 'programmer', 'programmeur', 'software engineer', 'software developer',
  'ingenieur logiciel', 'ingénieur logiciel', 'ingenieur developpement', 'ingénieur développement', 'full stack', 'fullstack',
  'full-stack', 'frontend', 'front-end', 'backend', 'back-end', 'web developer', 'ai engineer', 'ml engineer', 'llm engineer',
]);

const MAX_REQUIRED_YEARS = 5;

/** "Sr Java Developer": the config term "sr." needs the dot, but "Sr" alone in a title always means senior. */
const SR_TITLE = termMatcher(['sr']);

/** True if the location names a place (not empty, not only "Remote"/"Hybrid"/"On-site"). */
function knownPlace(location: string): boolean {
  return fold(location)
    .replace(/\b(remote|hybrid|hybride|on-?site|sur site|onsite|teletravail|full remote|job)\b/g, ' ')
    .replace(/[^\p{L}]+/gu, '')
    .length > 0;
}

export type FilterFn = (job: NormalizedJob) => string | undefined;

/**
 * Title-only pre-check used by scrapers to decide which detail pages to fetch. Deliberately loose (recall first):
 * a dev-looking title that is not certainly senior or an internship.
 */
export function buildTitlePrefilter(cfg: AppConfig): (title: string) => boolean {
  const titleReject = termMatcher(cfg.list('title_reject'));
  const titleRequire = termMatcher(cfg.list('title_require'));
  const keywords = termMatcher(cfg.list('keywords_include'));
  return (title) => !titleReject(title) && Boolean(titleRequire(title) || keywords(title));
}

/**
 * Cheap rule filter driven by the config tab. Returns the rejection reason, or undefined if the job passes.
 * Order matters only for which reason is shown.
 */
export function buildFilter(cfg: AppConfig): FilterFn {
  const blacklist = new Set(cfg.list('blacklist_companies').map((c) => fold(c).replace(/[^a-z0-9]/g, '')));
  const titleReject = termMatcher(cfg.list('title_reject'));
  const roleReject = termMatcher(cfg.list('role_reject'));
  const titleRequire = termMatcher(cfg.list('title_require'));
  const keywords = termMatcher(cfg.list('keywords_include'));
  const remoteSkip = new Set(cfg.list('remote_skip').map(fold));
  const places = cfg.list('locations_accept').map(fold);
  const acceptRemote = places.includes('remote');
  const onsitePlaces = termMatcher(places.filter((p) => p !== 'remote'));
  const onsiteAnywhere = cfg.bool('onsite_anywhere'); // relocation: the AI weighs visa / sponsorship

  return (job) => {
    if (blacklist.has(job.companyKey)) return 'blacklisted company';
    if (job.language === 'other') return 'posting not in English or French';

    const rejected = titleReject(job.title) ?? SR_TITLE(job.title);
    if (rejected) return `title contains "${rejected}"`;
    if (job.seniority === 'Intern') return 'internship';
    // A "Senior" label coming only from the job site (not the title) is not trusted enough to reject:
    // it stays in the seniority column and the AI weighs it against the description.

    const role = roleReject(job.title);
    if (role && !CORE_ROLE(job.title)) return `role outside targets ("${role}")`;
    // a title naming your stack ("Node + React + Nest.JS") counts as a development title too
    if (!titleRequire(job.title) && !keywords(job.title)) return 'not a development job title';
    if (!CLEARLY_DEV(job.title) && !keywords(`${job.title}\n${job.descriptionText}`)) return 'none of your stack keywords';

    if (job.workMode === 'Remote') {
      if (!acceptRemote) return 'remote jobs not accepted (locations_accept)';
      if (job.remoteEligibility && remoteSkip.has(fold(job.remoteEligibility))) return `remote: ${job.remoteEligibility}`;
    } else if (!onsiteAnywhere && knownPlace(job.locationRaw) && !onsitePlaces(`${job.locationRaw} ${job.city}`)) {
      // an empty location (or just "Hybrid") is unknown, not "abroad": the AI judges it from the description
      return `${job.workMode.toLowerCase()} in ${job.locationRaw || 'unknown location'}`;
    }

    if (job.requiredYears !== undefined && job.requiredYears >= MAX_REQUIRED_YEARS) return `requires ${job.requiredYears}+ years`;
    return undefined;
  };
}
