/** Display helpers. All times are shown in Tunis time (Africa/Tunis), whatever the device zone is. */

export const TZ = "Africa/Tunis";

export function parseDate(iso: string | null | undefined): Date | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** "just now", "5 min ago", "3 h ago", "yesterday", "4 days ago", "3 weeks ago", else a date. Future: "in 2 h". */
export function timeAgo(iso: string, nowMs = 0): string {
  const now = nowMs || Date.now();
  const d = parseDate(iso);
  if (!d) return "";
  const diff = now - d.getTime();
  if (diff < 0) return "in " + shortDuration(-diff);
  const min = Math.floor(diff / 60_000);
  if (min < 1) return "just now";
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.floor(h / 24);
  if (days === 1) return "yesterday";
  if (days < 14) return `${days} days ago`;
  if (days < 60) return `${Math.floor(days / 7)} weeks ago`;
  return formatDate(iso);
}

function shortDuration(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 60) return `${Math.max(min, 1)} min`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h`;
  return `${Math.round(h / 24)} days`;
}

function dayKey(d: Date): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}

/** "today 14:20", "tomorrow 09:05", "Tue 1 Dec, 14:20" (Tunis time). */
export function formatTunis(iso: string, nowMs = 0): string {
  const now = nowMs || Date.now();
  const d = parseDate(iso);
  if (!d) return "";
  const time = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit" }).format(d);
  const today = dayKey(new Date(now));
  const key = dayKey(d);
  if (key === today) return `today ${time}`;
  if (key === dayKey(new Date(now + 86_400_000))) return `tomorrow ${time}`;
  if (key === dayKey(new Date(now - 86_400_000))) return `yesterday ${time}`;
  const date = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" }).format(d);
  return `${date}, ${time}`;
}

/** "1 Dec 2026" (Tunis time). */
export function formatDate(iso: string): string {
  const d = parseDate(iso);
  if (!d) return "";
  return new Intl.DateTimeFormat("en-GB", { timeZone: TZ, day: "numeric", month: "short", year: "numeric" }).format(d);
}

/** Countdown to a future time: "1h 25m", "4m 05s", "any moment now". */
export function countdown(iso: string, nowMs = 0): string {
  const now = nowMs || Date.now();
  const d = parseDate(iso);
  if (!d) return "";
  const s = Math.floor((d.getTime() - now) / 1000);
  if (s <= 0) return "any moment now";
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = s % 60;
  if (h >= 24) return `${Math.floor(h / 24)}d ${h % 24}h`;
  if (h > 0) return `${h}h ${String(m).padStart(2, "0")}m`;
  return `${m}m ${String(sec).padStart(2, "0")}s`;
}

export type ScoreBand = "good" | "mid" | "low" | "none";

/** ≥70 green, 55–69 blue, <55 gray. */
export function scoreBand(score: number | null): ScoreBand {
  if (score === null || Number.isNaN(score)) return "none";
  if (score >= 70) return "good";
  if (score >= 50) return "mid"; // config review_threshold (50 since 2026-12-01)
  return "low";
}

export function plural(n: number, one: string, many = one + "s"): string {
  return `${n} ${n === 1 ? one : many}`;
}

/** "2026-12-01" (a Tunis calendar day) -> "1 Dec". */
export function formatDay(day: string, withWeekday = false): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
  if (!m) return day;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], 12));
  return new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", day: "numeric", month: "short", ...(withWeekday ? { weekday: "short" } : {}) }).format(d);
}

const nf = new Intl.NumberFormat("en-US");
const compactNf = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });

/** 1284 -> "1,284"; with compact: 12900 -> "12.9K" (only from 10,000). */
export function num(n: number, compact = false): string {
  return compact && Math.abs(n) >= 10_000 ? compactNf.format(n) : nf.format(n);
}

/** 0.183 -> "18%", 0.004 -> "0.4%". */
export function pct(ratio: number): string {
  if (!Number.isFinite(ratio)) return "–";
  const v = ratio * 100;
  return `${v > 0 && v < 1 ? v.toFixed(1) : Math.round(v)}%`;
}
