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
export type SendStatus = 'Pending' | 'Sent' | 'Failed' | 'Cancelled' | 'DryRun' | 'Manual' | '';

/** List item (cards). */
export interface JobCard {
  id: string;
  title: string; // cleaned job title from the application when there is one, else the raw posting title
  company: string;
  location: string; // city, else location_raw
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

/**
 * API (all JSON; every route except /api/auth/* requires the session cookie, else 401):
 *   POST  /api/auth/login        { passcode } -> 204 + httpOnly cookie (30 days) | 401 | 429 (too many attempts)
 *   POST  /api/auth/logout       -> 204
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
