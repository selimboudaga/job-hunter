import { arbeitnow } from './arbeitnow.js';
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

// Not scraped (checked 2026-12-01):
// - OptionCarriere: robots.txt disallows job pages, search and RSS (and it mirrors the Tunisian sites above).
// - Bayt, Wuzzuf, GulfTalent: block automated requests (403 / intermittent 502). Their jobs come through JSearch (Google Jobs).
// - Rekrute: only ~4 IT jobs reachable without its search page; Moroccan jobs come through JSearch.
// - Naukrigulf: no response.
// Job-alert emails (Gmail label jobs/raw, read through the Apps Script web app): LinkedIn / Indeed / Glassdoor alerts
// (only what the email says, their job pages are never fetched) and Tanitjobs alerts (its site blocks GitHub's servers).
export const COLLECTORS: readonly Collector[] = [
  remotive, remoteok, arbeitnow, himalayas, jobicy, weworkremotely, jsearch, keejob, tanitjobs, tunisietravail, emploitic,
  gmailalert,
];
