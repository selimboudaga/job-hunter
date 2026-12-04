/**
 * Send slots for approved spontaneous applications (used by the web app's approve route).
 * Pure and dependency-free (the web app imports this file directly).
 *
 * Each approved draft gets send_after = previous slot (or now) + a random delay [delayMin, delayMax] minutes, moved into
 * business hours [start, end) on a business day in `timeZone`, with at most `dailyCap` sends per local day (days
 * already holding `taken[day]` sends/slots are filled first, then the next business days). The Apps Script sender
 * re-checks hours and the cap when it sends.
 */

export interface SlotConfig {
  /** "HH:MM" local time. Invalid or empty range -> 09:00-17:00. */
  businessHoursStart: string;
  businessHoursEnd: string;
  /** "Mon", "Tue"… (first 3 letters, any case). None valid -> Mon-Fri. */
  businessDays: readonly string[];
  delayMinMinutes: number;
  delayMaxMinutes: number;
  /** Max sends per local day (spontaneous_daily_cap). */
  dailyCap: number;
  /** IANA zone (Africa/Tunis). Invalid -> Africa/Tunis. */
  timeZone: string;
}

const DEFAULT_TZ = 'Africa/Tunis';
const DAY_INDEX: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const MAX_DAYS_AHEAD = 60;

function validZone(tz: string): string {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz.trim() });
    return tz.trim() || DEFAULT_TZ;
  } catch {
    return DEFAULT_TZ;
  }
}

interface Parts {
  y: number;
  m: number;
  d: number;
  minutes: number;
  weekday: number;
}

function parts(t: number, tz: string): Parts {
  const f = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    weekday: 'short',
  });
  const p = Object.fromEntries(f.formatToParts(new Date(t)).map((x) => [x.type, x.value]));
  return {
    y: Number(p.year),
    m: Number(p.month),
    d: Number(p.day),
    minutes: (Number(p.hour) % 24) * 60 + Number(p.minute),
    weekday: DAY_INDEX[String(p.weekday).slice(0, 3).toLowerCase()] ?? 0,
  };
}

/** Local calendar day "YYYY-MM-DD" of instant t in tz. */
export function localDay(t: number, tz: string): string {
  const p = parts(t, validZone(tz));
  return `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`;
}

/** Local wall-clock (y-m-d, minutes after midnight) -> instant (DST-safe: offset re-checked). */
function zonedToUtc(y: number, m: number, d: number, minutes: number, tz: string): number {
  const guess = Date.UTC(y, m - 1, d, Math.floor(minutes / 60), minutes % 60);
  const offset = (t: number) => {
    const p = parts(t, tz);
    return Date.UTC(p.y, p.m - 1, p.d, Math.floor(p.minutes / 60), p.minutes % 60) - Math.floor(t / 60_000) * 60_000;
  };
  const o1 = offset(guess);
  let t = guess - o1;
  const o2 = offset(t);
  if (o2 !== o1) t = guess - o2;
  return t;
}

function parseHm(s: string): number | undefined {
  const m = /^(\d{1,2}):(\d{2})$/.exec(s.trim());
  if (!m) return undefined;
  const v = Number(m[1]) * 60 + Number(m[2]);
  return Number(m[2]) < 60 && v <= 24 * 60 ? v : undefined;
}

/**
 * `count` send times (ascending), each after `notBefore` (latest already-booked slot, or now) and after the previous one.
 * `taken`: local day -> sends already sent or booked that day (mutated copy is not returned; the input is not changed).
 */
export function planSendSlots(
  now: Date,
  count: number,
  cfg: SlotConfig,
  taken: ReadonlyMap<string, number>,
  random: () => number,
  notBefore?: Date,
): Date[] {
  const tz = validZone(cfg.timeZone);
  let start = parseHm(cfg.businessHoursStart) ?? 9 * 60;
  let end = parseHm(cfg.businessHoursEnd) ?? 17 * 60;
  if (end <= start) [start, end] = [9 * 60, 17 * 60];
  const days = new Set(cfg.businessDays.map((d) => DAY_INDEX[d.trim().slice(0, 3).toLowerCase()]).filter((d): d is number => d !== undefined));
  if (days.size === 0) [1, 2, 3, 4, 5].forEach((d) => days.add(d));
  let lo = Math.max(0, cfg.delayMinMinutes);
  let hi = Math.max(0, cfg.delayMaxMinutes);
  if (hi < lo) [lo, hi] = [hi, lo];
  // keep the delay well inside the business window so a slot always fits after the day's start
  hi = Math.min(hi, Math.max(0, end - start - 1));
  lo = Math.min(lo, hi);
  const cap = Math.max(1, Math.floor(cfg.dailyCap));
  const delay = () => Math.round((lo + Math.min(Math.max(random(), 0), 1) * (hi - lo)) * 60) * 1000;

  const used = new Map(taken);
  const out: Date[] = [];
  let cursor = Math.max(now.getTime(), notBefore?.getTime() ?? 0);
  const limit = now.getTime() + MAX_DAYS_AHEAD * 86_400_000;
  /** Start of the business day after the local day of t, plus a delay. */
  const nextDayStart = (t: number): number => {
    const p = parts(t, tz);
    for (let i = 1; i <= 14; i++) {
      const cal = new Date(Date.UTC(p.y, p.m - 1, p.d + i));
      if (days.has(cal.getUTCDay())) return zonedToUtc(cal.getUTCFullYear(), cal.getUTCMonth() + 1, cal.getUTCDate(), start, tz) + delay();
    }
    return t + 86_400_000;
  };

  for (let k = 0; k < count; k++) {
    let t = cursor + delay();
    for (let guard = 0; guard < 400 && t <= limit; guard++) {
      const p = parts(t, tz);
      if (!days.has(p.weekday) || p.minutes >= end) {
        t = nextDayStart(t);
        continue;
      }
      if (p.minutes < start) {
        t = zonedToUtc(p.y, p.m, p.d, start, tz) + delay();
        continue;
      }
      const day = localDay(t, tz);
      if ((used.get(day) ?? 0) >= cap) {
        t = nextDayStart(t);
        continue;
      }
      used.set(day, (used.get(day) ?? 0) + 1);
      break;
    }
    t = Math.floor(t / 1000) * 1000; // stored times have no milliseconds
    out.push(new Date(t));
    cursor = t;
  }
  return out;
}
