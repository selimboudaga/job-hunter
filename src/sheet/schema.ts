/**
 * Google Sheet schema: the single source of truth for tabs, columns, dropdowns and config defaults.
 * Used by scripts/setup-sheet.ts (creates/updates the Sheet) and by the pipeline / UI (reads & writes rows).
 *
 * Rules (CLAUDE.md): every row has a UUID `id`; rows are addressed by id, never by row number.
 * Columns are addressed by header name, so new columns can be appended without breaking code.
 * Times are ISO 8601 strings, always in Tunis time (UTC+01:00, no DST), e.g. 2026-11-30T15:00:00+01:00,
 * so they sort correctly as text and read naturally.
 *
 * Writers must: write with valueInputOption RAW (scraped text is never run as a formula), validate enum values
 * themselves (the API ignores the Sheet's dropdown rules), truncate text to the 50,000-char cell limit, and write only
 * the cells they change (the pipeline, Apps Script and the UI write to the same rows).
 */

// ---------------------------------------------------------------- enums

export const JOB_STATUSES = [
  'Filtered', // rejected by the rule filter (kept so it is never processed twice)
  'New',
  'Review',
  'Queued',
  'Sent',
  'Replied',
  'Followed-up',
  'Interview',
  'Offer',
  'Rejected',
  'Closed',
] as const;

export const SOURCES = [
  'Remotive',
  'RemoteOK',
  'Arbeitnow',
  'Himalayas',
  'Jobicy',
  'WeWorkRemotely',
  'Greenhouse',
  'Lever',
  'Ashby',
  'JSearch',
  'Tanitjobs',
  'Keejob',
  'OptionCarriere',
  'TunisieTravail',
  'Emploitic',
  'Workable',
  'GmailAlert',
  'Manual',
] as const;

export const WORK_MODES = ['Remote', 'Hybrid', 'On-site'] as const;
/**
 * Tunisia = Tunisia / Africa / North Africa explicitly allowed. MENA = open to neighbouring countries (Morocco, Algeria,
 * Egypt, Gulf…) but Tunisia not named: often hireable, the AI judges. Restricted = only countries far from Tunisia.
 */
export const REMOTE_ELIGIBILITY = ['Worldwide', 'EMEA', 'EU-only', 'US-only', 'Tunisia', 'MENA', 'Restricted', 'Unknown'] as const;
export type RemoteEligibility = (typeof REMOTE_ELIGIBILITY)[number];
export type WorkMode = (typeof WORK_MODES)[number];
export type RoleCategory = (typeof ROLE_CATEGORIES)[number];
export type Seniority = (typeof SENIORITIES)[number];
export type JobLanguage = (typeof JOB_LANGUAGES)[number];
export const ROLE_CATEGORIES = ['Full-Stack', 'Backend', 'Frontend', 'AI/LLM', 'Other'] as const;
export const SENIORITIES = ['Intern', 'Entry', 'Junior', 'Mid', 'Senior', 'Unknown'] as const;
/** Languages Selim applies in (email, CV, cover letter). */
export const LANGUAGES = ['en', 'fr'] as const;
/** Posting language: 'other' (e.g. German postings on Arbeitnow) is filtered out. */
export const JOB_LANGUAGES = ['en', 'fr', 'other'] as const;
export const LLM_PROVIDERS = ['claude', 'gemini'] as const;
export const APPLY_METHODS = ['email', 'form', 'portal', 'linkedin'] as const;
/**
 * Manual = apply kit ready, Selim applies himself (portal/form) or sends the prepared email himself.
 * Approval = spontaneous application drafted, waiting for Selim's approval in the app (approve -> Pending -> sent).
 */
export const SEND_STATUSES = ['Pending', 'Sent', 'Failed', 'Cancelled', 'DryRun', 'Manual', 'Approval'] as const;
/** email = auto-send by Apps Script; manual = apply kit; spontaneous = unsolicited application (always approved by Selim). */
export const APPLY_CHANNELS = ['email', 'manual', 'spontaneous'] as const;
export type ApplyChannel = (typeof APPLY_CHANNELS)[number];
/** public = recruitment address published on the company's own website (spontaneous applications; see source_url). */
export const CONTACT_ORIGINS = ['posting', 'reply', 'manual', 'public'] as const;
export const CONFIG_TYPES = ['string', 'number', 'boolean', 'list', 'time', 'date'] as const;

export type JobStatus = (typeof JOB_STATUSES)[number];
export type Source = (typeof SOURCES)[number];
export type SendStatus = (typeof SEND_STATUSES)[number];
export type ConfigType = (typeof CONFIG_TYPES)[number];

// ---------------------------------------------------------------- column / tab definitions

export type ColumnType =
  | 'id' // UUID
  | 'text'
  | 'longtext'
  | 'datetime' // ISO 8601 string with offset
  | 'date' // YYYY-MM-DD
  | 'number'
  | 'score' // integer 0-100
  | 'bool' // checkbox
  | 'enum'; // dropdown, see `options`

export interface Column {
  name: string;
  type: ColumnType;
  options?: readonly string[];
  note: string; // shown as a hover note on the header cell
  width?: number; // px
}

export interface TabDef {
  name: TabName;
  columns: readonly Column[];
}

export const TAB_NAMES = ['jobs', 'applications', 'contacts', 'source_health', 'config'] as const;
export type TabName = (typeof TAB_NAMES)[number];

const id: Column = { name: 'id', type: 'id', note: 'Unique ID (UUID). Rows are always found by this, never by row number.', width: 110 };
const createdAt: Column = { name: 'created_at', type: 'datetime', note: 'When the row was created.' };
const updatedAt: Column = { name: 'updated_at', type: 'datetime', note: 'Last time the row changed.' };

export const JOBS: TabDef = {
  name: 'jobs',
  columns: [
    id,
    createdAt,
    updatedAt,
    { name: 'status', type: 'enum', options: JOB_STATUSES, note: 'Pipeline status. Filtered = rejected by the rules. New = found, not decided yet. Review = needs you. Queued = email ready to send.', width: 100 },
    { name: 'source', type: 'enum', options: SOURCES, note: 'Job site the posting came from.', width: 110 },
    { name: 'source_job_id', type: 'text', note: "The job's ID on the source site." },
    { name: 'url', type: 'text', note: 'Link to the posting.', width: 160 },
    { name: 'dedupe_key', type: 'text', note: 'Hash of normalized company + title + location, used to skip duplicates across sources.' },
    { name: 'title', type: 'text', note: 'Job title as posted.', width: 220 },
    { name: 'company', type: 'text', note: 'Company name as posted.', width: 150 },
    { name: 'company_key', type: 'text', note: 'Normalized company name. Links to contacts and enforces 1 application per company per 30 days.' },
    { name: 'location_raw', type: 'text', note: 'Location text as posted.' },
    { name: 'city', type: 'text', note: 'City (Sousse, Monastir, Tunis…), empty if fully remote.' },
    { name: 'work_mode', type: 'enum', options: WORK_MODES, note: 'Remote / Hybrid / On-site.' },
    { name: 'remote_eligibility', type: 'enum', options: REMOTE_ELIGIBILITY, note: 'Who can apply for a remote job. Tunisia = Tunisia/Africa explicitly allowed. MENA = open to Morocco, Algeria, Egypt, Gulf… but Tunisia not named (the AI judges). Restricted = only countries far from Tunisia. Values listed in remote_skip (config) are filtered out.' },
    { name: 'company_timezone', type: 'text', note: "Company's IANA time zone (e.g. Europe/Paris). Emails are sent in its business hours." },
    { name: 'role_category', type: 'enum', options: ROLE_CATEGORIES, note: 'Full-Stack / Backend / Frontend / AI-LLM / Other.' },
    { name: 'seniority', type: 'enum', options: SENIORITIES, note: 'Seniority level from the posting. Senior / 5+ years are filtered out.' },
    { name: 'posted_at', type: 'datetime', note: 'Publication date on the source site.' },
    { name: 'salary', type: 'text', note: 'Salary as written in the posting (no filter).' },
    { name: 'language', type: 'enum', options: JOB_LANGUAGES, note: 'Posting language. The email, CV and cover letter use the same one. "other" (e.g. German) is filtered out.' },
    { name: 'description', type: 'longtext', note: 'Posting text, truncated to 20,000 characters. Left empty for Filtered jobs to keep the Sheet small.', width: 250 },
    { name: 'filter_reason', type: 'text', note: 'Why the rule filter rejected the job (status Filtered).', width: 180 },
    { name: 'score', type: 'score', note: 'AI fit score 0–100. Auto-send needs at least score_threshold (config).', width: 60 },
    { name: 'score_reasons', type: 'longtext', note: 'Short AI explanation of the score.', width: 250 },
    { name: 'scored_by', type: 'enum', options: LLM_PROVIDERS, note: 'Which AI scored it. A job is never re-scored.' },
    { name: 'scored_at', type: 'datetime', note: 'When it was scored.' },
    { name: 'apply_method', type: 'enum', options: APPLY_METHODS, note: 'How to apply. Only "email" can be sent automatically.' },
    { name: 'recommended_channel', type: 'text', note: 'AI advice on the best way to apply.' },
    { name: 'hr_email', type: 'text', note: 'Recruiter email, only if written in the posting.' },
    { name: 'hr_name', type: 'text', note: 'Recruiter name, only if written in the posting.' },
    { name: 'needs_cover_letter', type: 'bool', note: 'Checked if the posting asks for a cover letter (then the PDF is attached).' },
    { name: 'fit_focus', type: 'text', note: 'Letter slot filled by the AI: 4–12 word noun phrase.' },
    { name: 'proof_1_id', type: 'text', note: 'Letter slot: proof_bank id (type internship_final).' },
    { name: 'proof_2_id', type: 'text', note: 'Letter slot: proof_bank id (type other).' },
    { name: 'greeting', type: 'text', note: 'Letter slot: opening greeting.' },
    { name: 'salutation', type: 'text', note: 'Letter slot (FR only): salutation in the closing formula.' },
    { name: 'application_id', type: 'text', note: 'ID of the row in applications, if an email was queued/sent.' },
    { name: 'notes', type: 'longtext', note: 'Your notes.', width: 200 },
  ],
};

export const APPLICATIONS: TabDef = {
  name: 'applications',
  columns: [
    id,
    { name: 'job_id', type: 'text', note: 'ID of the job in the jobs tab.', width: 110 },
    { name: 'company', type: 'text', note: 'Company name (copied from the job).', width: 150 },
    { name: 'company_key', type: 'text', note: 'Normalized company name (1 application per company per 30 days).' },
    { name: 'job_title', type: 'text', note: 'Job title (copied from the job).', width: 200 },
    { name: 'to_email', type: 'text', note: 'Recipient address.', width: 180 },
    { name: 'to_name', type: 'text', note: 'Recipient name, if known.' },
    { name: 'language', type: 'enum', options: LANGUAGES, note: 'Language of the email and cover letter.' },
    { name: 'cv_variant', type: 'enum', options: LANGUAGES, note: 'Which CV PDF is attached (cv_link_en / cv_link_fr in config).' },
    { name: 'subject', type: 'text', note: 'Email subject.', width: 220 },
    { name: 'body', type: 'longtext', note: 'Email text.', width: 300 },
    { name: 'cover_letter_file_id', type: 'text', note: 'Drive file ID of the cover letter PDF attached to the email; empty if none.' },
    { name: 'send_status', type: 'enum', options: SEND_STATUSES, note: 'Pending = waiting for send_after. DryRun = logged, not sent. Cancelled = stopped from the UI.', width: 100 },
    { name: 'queued_at', type: 'datetime', note: 'When the email was prepared.' },
    { name: 'send_after', type: 'datetime', note: 'Earliest send time: company business hours + random delay + 2-hour cancel window.' },
    { name: 'sent_at', type: 'datetime', note: 'When it was actually sent.' },
    { name: 'gmail_thread_id', type: 'text', note: 'Gmail thread, used to detect replies and send the follow-up.' },
    { name: 'gmail_message_id', type: 'text', note: 'Gmail message ID.' },
    { name: 'last_reply_at', type: 'datetime', note: 'Last reply received from the company.' },
    { name: 'reply_snippet', type: 'longtext', note: 'First lines of the last reply.', width: 250 },
    { name: 'followup_due_at', type: 'datetime', note: 'When the single follow-up is due (sent + followup_after_days) if no reply.' },
    { name: 'followed_up_at', type: 'datetime', note: 'When the follow-up was sent.' },
    { name: 'closed_at', type: 'datetime', note: 'When it was closed (no reply after close_after_days).' },
    { name: 'error', type: 'longtext', note: 'Last send error, if any.', width: 200 },
    { name: 'channel', type: 'enum', options: APPLY_CHANNELS, note: 'email = sent automatically by Apps Script; manual = apply kit, you apply yourself; spontaneous = unsolicited application (needs your approval).' },
    { name: 'apply_url', type: 'text', note: 'Where to apply (the posting link).', width: 160 },
    { name: 'cover_letter_text', type: 'longtext', note: 'Cover letter text, ready to paste into a portal form.', width: 300 },
    { name: 'checks', type: 'longtext', note: 'Pre-send checks that failed (empty = all passed). An email is only sent automatically when this is empty.', width: 200 },
    { name: 'form_answers', type: 'longtext', note: 'Prepared answers for the application form, JSON list [{label, answer, kind, required, note}] (from the CV/profile only).', width: 250 },
    { name: 'form_source', type: 'text', note: 'Where the form questions came from: greenhouse, lever, ashby, workable, smartrecruiters, html (read from the apply page) or standard (usual questions, form not readable).' },
  ],
};

export const CONTACTS: TabDef = {
  name: 'contacts',
  columns: [
    id,
    { name: 'company', type: 'text', note: 'Company name.', width: 150 },
    { name: 'company_key', type: 'text', note: 'Normalized company name. Links the contact to all jobs of that company.' },
    { name: 'name', type: 'text', note: 'Contact name.', width: 160 },
    { name: 'email', type: 'text', note: 'Contact email.', width: 200 },
    { name: 'role', type: 'text', note: 'Their role (HR, CTO…), if known.' },
    { name: 'origin', type: 'enum', options: CONTACT_ORIGINS, note: 'Where we got it: the posting, a reply, or added by you.' },
    { name: 'first_job_id', type: 'text', note: 'Job where this contact was first found.' },
    { name: 'last_contacted_at', type: 'datetime', note: 'Last email sent to this contact.' },
    { name: 'notes', type: 'longtext', note: 'Your notes.', width: 200 },
    { name: 'website', type: 'text', note: 'Company website.', width: 160 },
    { name: 'city', type: 'text', note: 'City of the company (Sousse, Tunis…).' },
    { name: 'source_url', type: 'text', note: 'Page where the email is published (origin public). Never use an address that is not published by the company.', width: 160 },
  ],
};

export const SOURCE_HEALTH: TabDef = {
  name: 'source_health',
  columns: [
    id,
    { name: 'run_id', type: 'text', note: 'ID of the pipeline run (one run = all sources).' },
    { name: 'run_at', type: 'datetime', note: 'When the run happened.' },
    { name: 'source', type: 'enum', options: SOURCES, note: 'Job site checked.', width: 110 },
    { name: 'fetched', type: 'number', note: 'Postings returned by the site.' },
    { name: 'new_after_dedupe', type: 'number', note: 'Postings not seen before.' },
    { name: 'passed_filter', type: 'number', note: 'New postings that passed the rule filter.' },
    { name: 'scored', type: 'number', note: 'Postings scored by the AI.' },
    { name: 'duration_ms', type: 'number', note: 'Time spent on this source.' },
    { name: 'error', type: 'longtext', note: 'Error message if the source failed.', width: 250 },
    { name: 'zero_streak', type: 'number', note: 'Consecutive runs where the site returned 0 postings.' },
    { name: 'alert', type: 'bool', note: 'Checked when zero_streak reaches zero_alert_streak (config): the site is probably broken.' },
  ],
};

export const CONFIG: TabDef = {
  name: 'config',
  columns: [
    { name: 'key', type: 'text', note: 'Setting name (used by the code; do not rename).', width: 200 },
    { name: 'value', type: 'text', note: 'Setting value. Edit this column. Lists are comma-separated.', width: 380 },
    { name: 'type', type: 'enum', options: CONFIG_TYPES, note: 'How the code reads the value.', width: 80 },
    { name: 'description', type: 'longtext', note: 'What the setting does.', width: 420 },
  ],
};

export const TABS: readonly TabDef[] = [JOBS, APPLICATIONS, CONTACTS, SOURCE_HEALTH, CONFIG];

// ---------------------------------------------------------------- config defaults

export interface ConfigEntry {
  key: string;
  value: string;
  type: ConfigType;
  description: string;
}

/** Seeded once; values already in the Sheet are never overwritten by the setup script. */
export const CONFIG_DEFAULTS: readonly ConfigEntry[] = [
  // search
  { key: 'title_require', type: 'list', value: 'engineer, developer, developpeur, développeur, ingenieur, ingénieur, programmer, programmeur, dev, software, logiciel, full stack, fullstack, full-stack, backend, back-end, frontend, front-end, web, tech lead, technical lead, technical, integrateur, intégrateur, concepteur, informatique', description: 'The title must contain one of these, or one of your stack keywords (whole word): keeps only development jobs.' },
  { key: 'keywords_include', type: 'list', value: 'full stack, fullstack, full-stack, backend, back-end, frontend, front-end, node, node.js, nodejs, nestjs, express.js, expressjs, react, react.js, next.js, typescript, javascript, html, css, angular, vue.js, vuejs, python, fastapi, flask, java, spring boot, .net, asp.net, c#, mongodb, postgresql, mysql, sql, redis, docker, graphql, grpc, llm, rag, openai, gemini, langchain, ai engineer, genai, generative ai', description: 'The title or description must contain one of these (whole word): everything on your CV. Kept broad on purpose; the AI judges the fit. Avoid words that are also plain French/English ("vue", "express", "spring"): use vue.js, express.js, spring boot.' },
  { key: 'role_reject', type: 'list', value: 'qa, tester, test, sre, data scientist, data analyst, ios, android, embedded, firmware, salesforce, sap, designer, product manager, support, help desk, helpdesk, sales, business developer, business development, recruiter, marketing, security', description: 'Rejected (status Filtered) if the title contains one of these (whole word): roles clearly outside your targets. Mobile, DevOps and data engineering are not here on purpose (React Native, Docker, CI/CD are on your CV): the AI judges them.' },
  { key: 'title_reject', type: 'list', value: 'senior, sr., staff, principal, head of, director, 5+ years, intern, internship, stage, stagiaire, pfe, alternance', description: 'Rejected (status Filtered) if the title contains one of these as a whole word (so "intern" does not match "international"). Ambiguous words (lead, manager, architect) are not here on purpose: the AI judges those from the description.' },
  { key: 'locations_accept', type: 'list', value: 'Sousse, Monastir, Tunis, Tunisia, Tunisie, Remote', description: 'On-site/hybrid jobs must be in one of these places (whole word in the location); "Remote" = remote jobs accepted. "Tunisia/Tunisie" = anywhere in Tunisia. Tunis on-site is kept but scored lower and never auto-sent.' },
  { key: 'onsite_anywhere', type: 'boolean', value: 'FALSE', description: 'FALSE (Selim, 2026-12-01: abroad = remote only) = on-site/hybrid jobs outside locations_accept are rejected. TRUE = keep on-site jobs abroad for the AI (relocation).' },
  { key: 'remote_skip', type: 'list', value: 'US-only, Restricted', description: 'Remote eligibility values that are rejected (see the remote_eligibility column note in jobs).' },
  { key: 'blacklist_companies', type: 'list', value: '', description: 'Companies to always reject.' },
  { key: 'jsearch_searches', type: 'list', value: 'développeur Sousse @ tn, full stack developer Tunisia @ tn, développeur full stack Tunis @ tn, full stack developer remote United Kingdom @ remote:gb, junior full stack developer remote @ remote, développeur web Sousse @ tn, développeur react Tunis @ tn, software engineer remote Dubai UAE @ remote:ae, développeur Monastir @ tn, junior software developer Tunisia @ tn, développeur node.js nestjs Tunisie @ tn, software developer remote Germany @ remote:de, junior react developer remote @ remote, ingénieur développement logiciel Tunisie @ tn, développeur web Sfax @ tn, full stack developer remote Saudi Arabia @ remote:sa, react developer Tunisia @ tn, développeur full stack Sousse @ tn, junior node.js developer remote @ remote, junior software engineer remote UK @ remote:gb, développeur web junior Tunisie @ tn, software engineer Tunis @ tn, node.js developer Tunisia @ tn, software engineer remote Qatar @ remote:qa, développeur javascript typescript Tunisie @ tn, junior AI engineer LLM remote @ remote, AI engineer Tunisia @ tn, full stack developer remote Germany @ remote:de, développeur logiciel Tunisie @ tn, développeur full stack junior télétravail @ remote, junior developer Sousse @ tn, react node.js developer remote UAE @ remote:ae', description: 'JSearch (LinkedIn, Indeed, Glassdoor, Bayt, Tanitjobs, Farojob… via Google Jobs) searches, used in this order, jsearch_requests_per_day a day, then back to the start. Format: "query with a place name @ country-code" (tn = Google Jobs Tunisia; ae, sa, ma, fr…) or "query @ remote" (remote jobs open to Tunisia; "@ remote:gb" = another country\'s remote jobs). Name the city or country in the query: Google Jobs needs it. No commas inside a query.' },
  { key: 'jsearch_requests_per_day', type: 'number', value: '6', description: 'JSearch searches per day, split over the 4 runs (06:17 / 11:17 / 15:17 / 19:17 Tunis) as 2 / 1 / 2 / 1 for 6. Free plan = 200/month (hard limit): 6/day = 186 in a 31-day month. A manual run spends its time slot\'s searches again.' },
  { key: 'watchlist_greenhouse', type: 'list', value: 'canonical', description: 'Greenhouse board tokens checked every run (the name in boards.greenhouse.io/<token>). canonical = Canonical, home-based worldwide/EMEA, hires graduates. Optional "token=Company name".' },
  { key: 'watchlist_lever', type: 'list', value: '', description: 'Lever company handles checked every run (jobs.lever.co/<handle>), as "handle=Company name". Empty = Lever not checked.' },
  { key: 'watchlist_ashby', type: 'list', value: 'supabase=Supabase, posthog=PostHog', description: 'Ashby job boards checked every run (jobs.ashbyhq.com/<board>), as "board=Company name". Supabase and PostHog hire remote worldwide/EMEA.' },
  // scoring
  { key: 'score_threshold', type: 'number', value: '70', description: 'Minimum AI score for auto-send (only for postings that give an email).' },
  { key: 'review_threshold', type: 'number', value: '50', description: 'Minimum AI score for an apply kit (cover letter PDF + texts + link) and status Review.' },
  { key: 'auto_send_cities', type: 'list', value: 'Sousse, Monastir', description: 'On-site/hybrid jobs are auto-sent only in these cities (remote jobs: anywhere). Elsewhere: apply kit only.' },
  { key: 'contact_phone', type: 'string', value: '+216 93 390 222', description: 'Phone number written in letters and emails.' },
  { key: 'contact_email', type: 'string', value: 'selim8boudaga@gmail.com', description: 'Email written in the cover letter header.' },
  { key: 'linkedin_url', type: 'string', value: 'linkedin.com/in/selim-b-685a80309', description: 'LinkedIn URL written in letters and emails (from the CV).' },
  { key: 'score_batch_size', type: 'number', value: '10', description: 'Jobs per AI scoring call.' },
  { key: 'llm_primary', type: 'string', value: 'claude', description: 'AI used for scoring.' },
  { key: 'llm_fallback', type: 'string', value: 'gemini', description: 'AI used if the primary fails.' },
  { key: 'claude_model', type: 'string', value: 'claude-haiku-5-5', description: 'Claude model used for scoring (small and fast).' },
  { key: 'gemini_model', type: 'string', value: 'gemini-3.5-flash-lite', description: 'Gemini model used if Claude fails (needs GEMINI_API_KEY). gemini-2.5-flash was retired on 2026-12-01.' },
  { key: 'score_max_jobs_per_run', type: 'number', value: '150', description: 'Max jobs scored per run (cost and time guard). The rest are scored next run.' },
  // sending
  { key: 'dry_run', type: 'boolean', value: 'FALSE', description: 'TRUE = prepare emails but never send them (send_status DryRun). Switch to FALSE yourself after checking the first 3 days.' },
  { key: 'daily_cap', type: 'number', value: '8', description: 'Max emails sent per day.' },
  { key: 'spontaneous_daily_cap', type: 'number', value: '10', description: 'Max spontaneous applications sent per day (only those you approved in the app).' },
  { key: 'spontaneous_cooldown_days', type: 'number', value: '90', description: 'Max 1 spontaneous application per company in this many days.' },
  { key: 'form_salary_expectation', type: 'string', value: '', description: 'Salary expectation used in form answers (e.g. "2,500 TND net/month" or "€2,000/month remote"). Empty = "open to discussion" answer.' },
  { key: 'form_notice_period', type: 'string', value: 'Available immediately', description: 'Availability / notice period used in form answers.' },
  { key: 'company_cooldown_days', type: 'number', value: '30', description: 'Max 1 application per company in this many days.' },
  { key: 'cancel_window_hours', type: 'number', value: '2', description: 'Hours you have to cancel a queued email from the UI.' },
  { key: 'send_delay_min_minutes', type: 'number', value: '5', description: 'Random delay before sending: minimum.' },
  { key: 'send_delay_max_minutes', type: 'number', value: '45', description: 'Random delay before sending: maximum.' },
  { key: 'business_hours_start', type: 'time', value: '09:00', description: "Earliest send time, in the company's time zone." },
  { key: 'business_hours_end', type: 'time', value: '17:00', description: "Latest send time, in the company's time zone." },
  { key: 'business_days', type: 'list', value: 'Mon, Tue, Wed, Thu, Fri', description: 'Days emails may be sent.' },
  { key: 'tunis_onsite_auto_send', type: 'boolean', value: 'FALSE', description: 'Tunis on-site jobs are never auto-sent.' },
  { key: 'followup_after_days', type: 'number', value: '7', description: 'Send 1 follow-up if no reply after this many days.' },
  { key: 'close_after_days', type: 'number', value: '14', description: 'Mark Closed if no reply after this many days.' },
  { key: 'cv_link_en', type: 'string', value: '', description: 'Drive link of the English CV PDF (attached to emails as a file).' },
  { key: 'cv_link_fr', type: 'string', value: '', description: 'Drive link of the French CV PDF (attached to emails as a file).' },
  // reporting
  { key: 'digest_hour', type: 'number', value: '20', description: 'Hour of the daily digest email (Tunis time).' },
  { key: 'timezone', type: 'string', value: 'Africa/Tunis', description: 'Your time zone.' },
  { key: 'zero_alert_streak', type: 'number', value: '2', description: 'Alert when a source returns 0 postings this many runs in a row.' },
];
