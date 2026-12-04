/**
 * Which ATS / job site a link belongs to. Pure (no network).
 */

export type AtsRef =
  | { ats: 'greenhouse'; board: string; id: string }
  | { ats: 'lever'; company: string; id: string }
  | { ats: 'ashby'; org: string; id: string }
  | { ats: 'workable'; account: string; shortcode: string }
  | { ats: 'smartrecruiters'; company: string; id: string };

/** Sites where applying needs an account, JavaScript or a captcha: never read, the standard questions are used. */
const LOGIN_SITES: Array<[RegExp, string]> = [
  [/(^|\.)linkedin\.com$/, 'linkedin'],
  [/(^|\.)tanitjobs\.com$/, 'tanitjobs'],
  [/(^|\.)keejob\.com$/, 'keejob'],
  [/(^|\.)tunisietravail\.net$/, 'tunisietravail'],
  [/(^|\.)emploitic\.com$/, 'emploitic'],
  [/(^|\.)himalayas\.app$/, 'himalayas'],
  [/(^|\.)weworkremotely\.com$/, 'weworkremotely'],
  [/(^|\.)remotive\.com$/, 'remotive'],
  [/(^|\.)jobicy\.com$/, 'jobicy'],
  [/(^|\.)remoteok\.(com|io)$/, 'remoteok'],
  [/(^|\.)arbeitnow\.com$/, 'arbeitnow'],
  [/(^|\.)indeed\.[a-z.]+$/, 'indeed'],
  [/(^|\.)glassdoor\.[a-z.]+$/, 'glassdoor'],
  [/(^|\.)bayt\.com$/, 'bayt'],
  [/(^|\.)wuzzuf\.net$/, 'wuzzuf'],
  [/(^|\.)myworkdayjobs\.com$/, 'workday'],
  [/(^|\.)workday\.com$/, 'workday'],
  [/(^|\.)teamtailor\.com$/, 'teamtailor'],
  [/(^|\.)jobs\.personio\.(de|com)$/, 'personio'],
  [/(^|\.)bamboohr\.com$/, 'bamboohr'],
  [/(^|\.)breezy\.hr$/, 'breezy'],
  [/(^|\.)recruitee\.com$/, 'recruitee'],
  [/(^|\.)google\.com$/, 'google'],
];

export function parseUrl(raw: string): URL | undefined {
  try {
    const u = new URL(raw.trim());
    return u.protocol === 'https:' || u.protocol === 'http:' ? u : undefined;
  } catch {
    return undefined;
  }
}

/** Greenhouse / Lever / Ashby / Workable / SmartRecruiters job link -> its ids. */
export function detectAts(raw: string): AtsRef | undefined {
  const u = parseUrl(raw);
  if (!u) return undefined;
  const host = u.hostname.toLowerCase();
  const parts = u.pathname.split('/').filter(Boolean);
  if (/(^|\.)greenhouse\.io$/.test(host)) {
    // boards.greenhouse.io/<board>/jobs/<id>, job-boards.greenhouse.io/<board>/jobs/<id>, ...embed/job_app?for=<board>&token=<id>
    const forBoard = u.searchParams.get('for');
    const token = u.searchParams.get('token') ?? u.searchParams.get('gh_jid');
    if (forBoard && token && /^\d+$/.test(token)) return { ats: 'greenhouse', board: forBoard, id: token };
    const k = parts.indexOf('jobs');
    if (k > 0 && parts[k + 1] && /^\d+$/.test(parts[k + 1]!)) return { ats: 'greenhouse', board: parts[k - 1]!, id: parts[k + 1]! };
    return undefined;
  }
  if (host === 'jobs.lever.co' || host === 'jobs.eu.lever.co') {
    if (parts.length >= 2 && /^[0-9a-f-]{36}$/i.test(parts[1]!)) return { ats: 'lever', company: parts[0]!, id: parts[1]! };
    return undefined;
  }
  if (host === 'jobs.ashbyhq.com') {
    if (parts.length >= 2 && /^[0-9a-f-]{36}$/i.test(parts[1]!)) return { ats: 'ashby', org: parts[0]!, id: parts[1]! };
    return undefined;
  }
  if (host === 'apply.workable.com' || host.endsWith('.workable.com')) {
    const j = parts.indexOf('j');
    if (j !== -1 && parts[j + 1]) {
      const account = host === 'apply.workable.com' ? (j > 0 ? parts[0]! : '') : host.split('.')[0]!;
      return { ats: 'workable', account, shortcode: parts[j + 1]!.toUpperCase() };
    }
    return undefined;
  }
  if (host === 'jobs.smartrecruiters.com' || host === 'careers.smartrecruiters.com') {
    if (parts.length >= 2 && /^\d+/.test(parts[1]!)) return { ats: 'smartrecruiters', company: parts[0]!, id: parts[1]!.replace(/-.*$/, '') };
    return undefined;
  }
  return undefined;
}

/** Job board / ATS that needs a login or JavaScript ('' = unknown site, worth reading as HTML). */
export function loginSite(raw: string): string {
  const u = parseUrl(raw);
  if (!u) return '';
  const host = u.hostname.toLowerCase();
  return LOGIN_SITES.find(([re]) => re.test(host))?.[1] ?? '';
}
