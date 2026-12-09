/**
 * CONTRACT between the API routes (web/app/api/**) and the UI. Do not change without updating both sides.
 * Plain JSON shapes (no Dates: ISO strings in Tunis time, e.g. "2026-12-01T14:20:26+01:00").
 * Source of truth for statuses and columns: ../../src/sheet/schema.ts (the Google Sheet).
 */

export type JobStatus =
  | 'Filtered' | 'New' | 'Review' | 'Queued' | 'Sent' | 'Replied' | 'Followed-up'
  | 'Interview' | 'Offer' | 'Rejected' | 'Closed';

export type WorkMode = 'Remote' | 'Hybrid' | 'On-site' | '';
export type Channel = 'email' | 'manual' | 'spontaneous';
export type SendStatus = 'Pending' | 'Sent' | 'Failed' | 'Cancelled' | 'DryRun' | 'Manual' | 'Approval' | '';

/** List item (cards). */
export interface JobCard {
  id: string;
  title: string; // cleaned job title from the application when there is one, else the raw posting title
  company: string;
  location: string; // city, else location_raw; a list of 4+ places is shortened ('Worldwide' if eligibility Worldwide, else 'A, B +12 more')
  workMode: WorkMode;
  score: number | null;
  status: JobStatus;
  source: string;
  postedAt: string; // '' if unknown
  updatedAt: string;
  salary: string;
  hasKit: boolean; // an application row exists (cover letter text / PDF / email ready)
  hasPdf: boolean;
  channel: Channel | '';
  sendAfter: string; // queued emails only, else ''
  lastReplyAt: string; // '' if none
}

/** One prepared answer for an application form field (applications.form_answers). Written only from CV/profile facts. */
export interface FormAnswer {
  label: string; // the form's question/field label, as shown on the form
  answer: string; // ready to paste; '' for file fields (note says which file)
  kind: 'text' | 'long' | 'choice' | 'number' | 'date' | 'link' | 'file';
  required: boolean;
  note: string; // e.g. 'upload cv_en.pdf', 'pick: Yes', '' if none
}

export interface ApplicationDetail {
  id: string;
  channel: Channel | '';
  sendStatus: SendStatus;
  jobTitle: string;
  toEmail: string;
  toName: string;
  language: 'en' | 'fr';
  subject: string;
  body: string; // email text
  coverLetterText: string;
  coverLetterUrl: string; // https://drive.google.com/file/d/<id>/view, '' if no PDF
  applyUrl: string;
  queuedAt: string;
  sendAfter: string;
  sentAt: string;
  followupDueAt: string;
  followedUpAt: string;
  lastReplyAt: string;
  replySnippet: string;
  checks: string; // failed pre-send checks, '' = all passed
  error: string;
  formAnswers: FormAnswer[]; // [] if not prepared yet
  formSource: string; // greenhouse | lever | ashby | workable | smartrecruiters | html | standard | ''
}

export interface JobDetail extends JobCard {
  url: string;
  description: string;
  scoreReasons: string;
  remoteEligibility: string;
  seniority: string;
  roleCategory: string;
  language: string;
  applyMethod: string;
  hrEmail: string;
  hrName: string;
  recommendedChannel: string;
  notes: string;
  filterReason: string;
  application: ApplicationDetail | null;
}

export interface SourceHealthItem {
  source: string;
  fetched: number;
  newAfterDedupe: number;
  passedFilter: number;
  error: string;
  alert: boolean;
}

export interface Stats {
  counts: {
    review: number; // waiting for Selim (kits ready)
    queued: number; // emails waiting to be sent
    applied: number; // Sent + Followed-up
    replied: number; // Replied
    interview: number;
    offer: number;
    newToday: number; // kits created in the last 24 h
    approval: number; // spontaneous applications waiting for Selim's approval
    appliedAll: number; // the Applied screen: Sent, Followed-up, Replied, Interview, Offer
    explore: number; // the Explore screen: status New with a score
  };
  dryRun: boolean;
  lastRunAt: string; // '' if no run yet
  sources: SourceHealthItem[]; // last pipeline run
}

/** GET /api/jobs?view=... */
export type JobsView =
  | 'review' // status Review, best score first
  | 'queued' // status Queued, soonest send_after first
  | 'applied' // Sent, Followed-up, Replied, Interview, Offer — most recently updated first
  | 'archive' // Rejected, Closed — most recently updated first
  | 'explore'; // status New with a score — best score first; supports ?q= (title/company) and ?minScore=

/** PATCH /api/jobs/:id body. One action per call; `notes` may be sent alone or with an action. */
export type JobAction =
  | 'applied' // Selim applied himself: job -> Sent; its application (if any) -> send_status Sent, sent_at now
  | 'not_interested' // job -> Closed; application (if any) -> Cancelled
  | 'interview'
  | 'offer'
  | 'rejected'
  | 'reopen'; // back to Review (or New if no kit)

export interface JobPatch {
  action?: JobAction;
  notes?: string;
}

/** GET /api/insights — charts and stats. All counts over the whole jobs/applications tabs. */
export interface Insights {
  generatedAt: string;
  thresholds: { review: number; autoSend: number }; // config review_threshold (55) / score_threshold (70)
  totals: {
    collected: number; // all job rows (incl. Filtered)
    passed: number; // status != Filtered
    scored: number; // score filled
    kits: number; // jobs with an application row (apply kit or email)
    applied: number; // jobs with a Sent application, or status Sent/Followed-up/Replied/Interview/Offer — DryRun excluded
    replied: number; // applied with last_reply_at set, or job status Replied/Interview/Offer
    interviews: number; // job status Interview or Offer
    offers: number;
    responseRate: number; // replied / applied, 0..1 (0 when applied = 0)
  };
  /** Fixed order: Collected, Passed filter, Scored by AI, Apply kit, Applied, Replied, Interview. */
  funnel: Array<{ stage: string; count: number }>;
  /** Last 30 Tunis days, oldest first, zero-filled. Keyed by created_at (jobs) / sent_at (applied). */
  daily: Array<{ date: string; collected: number; passed: number; kits: number; applied: number }>;
  /** 10 buckets: 0–9, 10–19, …, 90–100 (scored jobs). */
  scoreBuckets: Array<{ from: number; to: number; count: number }>;
  /** One row per source that has any job, sorted by passed desc then collected desc. */
  bySource: Array<{ source: string; collected: number; passed: number; kits: number; avgScore: number | null }>;
  /** Jobs that passed the filter. '' work_mode -> 'Unknown'. */
  workMode: Array<{ mode: 'Remote' | 'Hybrid' | 'On-site' | 'Unknown'; count: number }>;
  /** Scored jobs by remote_eligibility ('' -> 'Unknown'), sorted desc. */
  eligibility: Array<{ label: string; count: number }>;
  /** Top 8 reasons among Filtered jobs, quoted terms stripped (e.g. 'title contains "senior"' -> 'title contains'). */
  filterReasons: Array<{ reason: string; count: number }>;
}

/** Spontaneous application (applications row with channel 'spontaneous'; target company in the contacts tab). */
export interface SpontaneousItem {
  id: string; // applications row id
  company: string;
  website: string;
  city: string;
  toEmail: string;
  emailSourceUrl: string; // page where the company publishes this address
  language: 'en' | 'fr';
  subject: string;
  body: string;
  status: SendStatus; // Approval (waiting for you) | Pending (approved, queued) | Sent | Cancelled (skipped) | Failed
  queuedAt: string;
  sentAt: string;
  lastReplyAt: string;
  error: string;
}

/**
 * API (all JSON, no auth — Selim's choice 2026-12-01; pages and API send X-Robots-Tag: noindex):
 *   GET   /api/insights          -> Insights
 *   GET   /api/spontaneous?status=approval|queued|sent|skipped  -> { items: SpontaneousItem[] }
 *   POST  /api/spontaneous/approve { ids: string[] } -> { approved: number }  (Approval -> Pending, send_after = next send slot)
 *   POST  /api/spontaneous/skip    { ids: string[] } -> { skipped: number }   (Approval -> Cancelled)
 *   GET   /api/jobs?view=&q=&minScore=&limit=   -> { jobs: JobCard[] }
 *   GET   /api/jobs/:id          -> JobDetail | 404
 *   PATCH /api/jobs/:id          JobPatch -> JobDetail
 *   POST  /api/jobs/:id/cancel   -> JobDetail   (only status Queued + application Pending; else 409)
 *   GET   /api/stats             -> Stats
 *   PATCH /api/config            { dryRun: boolean } -> Stats
 * Errors: { error: string } with the right status code.
 */
export interface ApiError {
  error: string;
}
