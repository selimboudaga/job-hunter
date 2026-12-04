/**
 * Application-form answers (applications.form_answers / form_source).
 * The FormAnswer shape is the web contract (web/lib/types.ts): keep both in step.
 */

export type FormKind = 'text' | 'long' | 'choice' | 'number' | 'date' | 'link' | 'file';
export type Lang = 'en' | 'fr';

/** Where the questions came from (applications.form_source). */
export type FormSource = 'greenhouse' | 'lever' | 'ashby' | 'workable' | 'smartrecruiters' | 'html' | 'standard';

/** One question of an application form, as read from the ATS / apply page (or from the standard set). */
export interface FormField {
  label: string;
  kind: FormKind;
  required: boolean;
  /** Choice fields: the option texts exactly as the form shows them. */
  options?: string[];
  /** Choice fields: several options may be picked. */
  multi?: boolean;
  /** Help text under the question (plain text, short). */
  description?: string;
  /** Max characters accepted by the form, when it says. */
  maxLength?: number;
  /** Voluntary self-identification (EEO: gender, race, veteran, disability…): never answered for Selim. */
  personal?: boolean;
}

export interface FormSpec {
  source: FormSource;
  fields: FormField[];
  /** The employer's application page, when found (e.g. through the company's public job board). */
  formUrl?: string;
  /** ATS or site the job is applied on (greenhouse, workable, linkedin, tanitjobs…), for the standard set and notes. */
  site?: string;
}

/** One prepared answer (applications.form_answers is a JSON list of these). Same shape as web/lib/types.ts. */
export interface FormAnswer {
  label: string;
  answer: string; // '' for file fields and for questions the CV cannot answer (the note says why)
  kind: FormKind;
  required: boolean;
  note: string;
}

/** What the form reader and the answer writer need about a job (jobs + applications columns, as strings). */
export interface FormJob {
  id: string;
  title: string; // cleaned title (applications.job_title) or the raw one
  company: string;
  source: string; // jobs.source
  url: string; // posting link
  applyUrl: string; // applications.apply_url (usually = url)
  workMode: string; // Remote | Hybrid | On-site
  city: string;
  locationRaw: string;
  remoteEligibility: string;
  description: string;
  language: Lang;
}

/** Candidate contact data from the config tab (+ links from the CV). */
export interface FormContact {
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  linkedinUrl: string; // full https URL
  githubUrl: string;
  city: string; // Sousse
  country: Record<Lang, string>;
  noticePeriod: string; // config form_notice_period
  salaryExpectation: string; // config form_salary_expectation ('' = open to discussion)
}

export interface FormResult {
  source: FormSource;
  answers: FormAnswer[];
  /** Non-fatal notes for the run log. */
  warnings: string[];
}
