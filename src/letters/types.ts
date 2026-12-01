/**
 * CONTRACT (shared by the letter builder, the PDF/Drive layer and the application planner).
 * Do not change without updating all sides.
 *
 * Templates in templates/ are FINAL (approved by Selim): fill them, never restyle or rewrite them.
 * The AI only picked fit_focus, proof ids, greeting, salutation (stored in the jobs tab by the scorer);
 * everything else is filled by code from templates/style_rules.json -> code_values and the config tab.
 */

export type Lang = 'en' | 'fr';

/** What the builder needs about the job (jobs-tab columns, as strings). */
export interface LetterJob {
  id: string;
  title: string; // raw posting title, cleaned by the builder
  company: string;
  source: string; // jobs.source enum value (Keejob, Tanitjobs, JSearch…)
  work_mode: string; // Remote | Hybrid | On-site
  city: string;
  location_raw: string;
  description: string; // used for opening_stack detection
  language: Lang; // language to apply in (from the scorer)
}

/** The AI's letter slots (jobs-tab columns), already validated by the scorer. */
export interface LetterSlots {
  fit_focus: string; // '' if the scorer blanked it (then checks fail -> no auto-send)
  proof_1_id: string;
  proof_2_id: string;
  greeting: string;
  salutation: string; // FR only
}

/** Contact info from the config tab. */
export interface Contact {
  phone: string;
  email: string;
  linkedinUrl: string;
}

export interface LetterInput {
  job: LetterJob;
  slots: LetterSlots;
  contact: Contact;
  /** True when the cover letter PDF is attached to the EMAIL (CLAUDE.md: only if the posting asks for one). */
  attachCoverLetter: boolean;
  /** Date written on the letter (default: today in Tunis). */
  date?: Date;
}

export interface LetterOutput {
  lang: Lang;
  jobTitle: string; // cleaned title used in every text
  emailSubject: string;
  emailBody: string; // plain text, from templates/email.{lang}.md
  coverLetterSubject: string;
  coverLetterText: string; // plain text (body paragraphs + closing), from templates/cover_letter.{lang}.md
  coverLetterHtml: string; // full HTML page from templates/cover_letter.html, ready for the PDF renderer
  /** templates/style_rules.json -> checks_before_auto_send. Empty failures = all passed. */
  checks: { ok: boolean; failures: string[] };
}

/** Implemented in src/letters/build.ts */
export type BuildLetters = (input: LetterInput) => LetterOutput;

/** Implemented in src/letters/pdf.ts: A4 PDF via Puppeteer (printBackground, bundled fonts). */
export interface PdfRenderer {
  render(html: string): Promise<Uint8Array>;
  close(): Promise<void>; // one browser per run, closed at the end
}

/**
 * Implemented in src/drive/upload.ts: POSTs the PDF to the Apps Script web app (apps-script/Code.gs), which saves it
 * in Selim's Drive (runs as him: no Drive API, no service-account storage) and returns the file id.
 * Env: APPS_SCRIPT_URL (web app /exec URL), APPS_SCRIPT_TOKEN (shared secret, also stored in Script Properties).
 */
export interface DriveUploader {
  available(): boolean; // false when the env vars are missing (then kits are built without a PDF)
  upload(fileName: string, pdf: Uint8Array): Promise<{ fileId: string; url: string }>;
}
