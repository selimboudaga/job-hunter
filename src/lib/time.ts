/** All stored times are ISO 8601 in Tunis time: UTC+01:00, no daylight saving. */
const TUNIS_OFFSET_MS = 60 * 60 * 1000;

export function toTunisIso(d: Date): string {
  return new Date(d.getTime() + TUNIS_OFFSET_MS).toISOString().replace(/\.\d{3}Z$/, '+01:00');
}

export function nowTunisIso(): string {
  return toTunisIso(new Date());
}

/** Parses epoch seconds/ms or a date string. ISO strings without a zone are read as UTC. */
export function parseDate(v: unknown): Date | undefined {
  if (v === null || v === undefined || v === '') return undefined;
  if (typeof v === 'number') return new Date(v < 1e12 ? v * 1000 : v);
  const s = String(v).trim();
  const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?(\.\d+)?$/.test(s) ? `${s}Z` : s;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? undefined : d;
}
