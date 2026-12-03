import { arbeitnow } from './arbeitnow.js';
import { ashby, greenhouse, lever } from './ats.js';
import { emploitic } from './emploitic.js';
import { gmailalert } from './gmailalert.js';
import { himalayas } from './himalayas.js';
import { jobicy } from './jobicy.js';
import { jsearch } from './jsearch.js';
import { keejob } from './keejob.js';
import { remoteok } from './remoteok.js';
import { remotive } from './remotive.js';
import { tanitjobs } from './tanitjobs.js';
import { tunisietravail } from './tunisietravail.js';
import type { Collector } from './types.js';
import { weworkremotely } from './weworkremotely.js';
import { workable } from './workable.js';

// Not scraped (checked 2026-12-01):
// - OptionCarriere: robots.txt disallows job pages, search and RSS (and it mirrors the Tunisian sites above).
// - Bayt, Wuzzuf, GulfTalent: block automated requests (403 / intermittent 502). Their jobs come through JSearch (Google Jobs).
// - Rekrute: only ~4 IT jobs reachable without its search page; Moroccan jobs come through JSearch.
// - Naukrigulf: no response.
// Checked 2026-12-03, not added:
// - Farojob: no job posted since 2026-11-17, feeds disallowed by robots.txt; its postings come through JSearch.
// - emploitunisie.com: no response. Jooble: API key on request, Tunisia coverage not confirmed (tn.jooble.org down).
// - Tunisian IT companies (InstaDeep, Vermeg, Sofrecom, Proxym, Wevioo, Telnet, Linedata, Expensya, Cynapsys, Sopra,
//   Actia): no public Greenhouse / Lever / Ashby / SmartRecruiters / Recruitee board found; Talan's SmartRecruiters
//   board has 0 Tunisian postings. Workable's search covers every Tunisian company hiring through Workable.
// Job-alert emails (Gmail label jobs/raw, read through the Apps Script web app): LinkedIn / Indeed / Glassdoor alerts
// (only what the email says, their job pages are never fetched) and Tanitjobs alerts (its site blocks GitHub's servers).
export const COLLECTORS: readonly Collector[] = [
  remotive, remoteok, arbeitnow, himalayas, jobicy, weworkremotely, jsearch, keejob, tanitjobs, tunisietravail, emploitic,
  workable, greenhouse, lever, ashby, gmailalert,
];
