import type { AppConfig } from '../sheet/config.js';
import type { Source } from '../sheet/schema.js';

/** A posting as returned by a source, before normalization. */
export interface RawJob {
  source: Source;
  sourceJobId: string;
  url: string; // link to the posting on the source (kept so the source gets credit)
  title: string;
  company: string;
  location: string; // location text as posted, '' if none
  remote?: boolean; // the source says the job is remote
  allowedCountries?: string[]; // explicit list of countries allowed to apply; [] = anywhere
  postedAt?: Date;
  salary?: string;
  descriptionHtml: string;
  seniorityHint?: string; // the source's own level field
  employmentType?: string;
  minYears?: number; // minimum years of experience, when the source gives it as a field
}

export interface CollectContext {
  cfg: AppConfig;
  now: Date;
  /** Non-fatal notes for the run report (e.g. "JSearch quota: 15 searches left"). */
  warn(message: string): void;
  /** True if this posting is already in the Sheet (skip fetching its detail page). */
  isKnown(source: Source, sourceJobId: string): boolean;
  /** Cheap title check: could this be a job for us? Only these get their detail page fetched. */
  looksRelevant(title: string): boolean;
}

export interface Collector {
  source: Source;
  /** False = skipped this run (e.g. missing API key); not counted as a failure in source_health. */
  enabled?(): boolean;
  /** False = nothing to read with this config (e.g. empty watchlist): skipped silently, no source_health row. */
  configured?(cfg: AppConfig): boolean;
  /** Paid/limited quota: skipped in dry runs unless named explicitly with --sources. */
  costly?: boolean;
  collect(ctx: CollectContext): Promise<RawJob[]>;
}
