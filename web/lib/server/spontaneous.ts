/**
 * Spontaneous applications (applications rows with channel 'spontaneous', drafted by src/spontaneous/run.ts).
 * Selim approves each draft here: Approval -> Pending with a staggered send_after; Apps Script (Sender.gs) sends
 * Pending rows in business hours, at most spontaneous_daily_cap a day. Skip: Approval -> Cancelled.
 * Only rows still in Approval change, so a double tap or a stale screen never re-queues anything.
 */
import { toTunisIso } from '../../../src/lib/time';
import type { SendStatus, SpontaneousItem } from '../types';
import { HttpError } from './http';
import { s, time } from './jobs';
import type { RowUpdate, SheetStore } from './sheetCore';

export type SpontaneousView = 'approval' | 'queued' | 'sent' | 'skipped';
export const SPONTANEOUS_VIEWS: readonly SpontaneousView[] = ['approval', 'queued', 'sent', 'skipped'];

const VIEW_STATUSES: Record<SpontaneousView, readonly SendStatus[]> = {
  approval: ['Approval'],
  queued: ['Pending'],
  sent: ['Sent', 'DryRun', 'Failed'],
  skipped: ['Cancelled'],
};

/** First approved email goes out after this delay, the next ones FIRST_DELAY + i * GAP later (business hours apply). */
const FIRST_DELAY_MS = 10 * 60 * 1000;
const GAP_MS = 20 * 60 * 1000;
const MAX_IDS = 50;

const APP_COLS = [
  'channel', 'company', 'to_email', 'language', 'subject', 'body', 'send_status', 'queued_at', 'sent_at', 'last_reply_at',
  'error', 'apply_url',
] as const;

export function parseView(v: string | null): SpontaneousView {
  const view = (v ?? 'approval') as SpontaneousView;
  if (!SPONTANEOUS_VIEWS.includes(view)) throw new HttpError(400, `status must be one of ${SPONTANEOUS_VIEWS.join(', ')}`);
  return view;
}

export function parseIds(body: Record<string, unknown>): string[] {
  const ids = body.ids;
  if (!Array.isArray(ids) || ids.length === 0) throw new HttpError(400, 'ids must be a non-empty list');
  if (ids.length > MAX_IDS) throw new HttpError(400, `at most ${MAX_IDS} ids at a time`);
  const out = ids.map((x) => (typeof x === 'string' ? x.trim() : ''));
  if (out.some((x) => !/^[A-Za-z0-9-]{1,64}$/.test(x))) throw new HttpError(400, 'invalid id');
  return [...new Set(out)];
}

export async function listSpontaneous(store: SheetStore, view: SpontaneousView): Promise<SpontaneousItem[]> {
  const read = await store.read({ applications: APP_COLS, contacts: ['email', 'website', 'city', 'source_url'] });
  const contactByEmail = new Map<string, Record<string, string>>();
  for (const c of read.contacts!.rows) {
    const e = s(c, 'email').toLowerCase();
    if (e && !contactByEmail.has(e)) contactByEmail.set(e, c);
  }
  const wanted = VIEW_STATUSES[view];
  const items = read.applications!.rows
    .filter((a) => s(a, 'channel') === 'spontaneous' && wanted.includes(s(a, 'send_status') as SendStatus))
    .map((a): SpontaneousItem => {
      const c = contactByEmail.get(s(a, 'to_email').toLowerCase());
      return {
        id: a.id!,
        company: s(a, 'company'),
        website: s(c, 'website') || s(a, 'apply_url'),
        city: s(c, 'city'),
        toEmail: s(a, 'to_email'),
        emailSourceUrl: s(c, 'source_url'),
        language: s(a, 'language') === 'en' ? 'en' : 'fr',
        subject: s(a, 'subject'),
        body: a.body ?? '',
        status: s(a, 'send_status') as SendStatus,
        queuedAt: s(a, 'queued_at'),
        sentAt: s(a, 'sent_at'),
        lastReplyAt: s(a, 'last_reply_at'),
        error: s(a, 'error'),
      };
    });
  // waiting / queued: oldest first; sent / skipped: newest first
  const key = (i: SpontaneousItem) => time(i.sentAt || i.queuedAt) || 0;
  return items.sort((x, y) => (view === 'approval' || view === 'queued' ? key(x) - key(y) : key(y) - key(x)));
}

async function change(store: SheetStore, ids: string[], cells: (i: number) => Record<string, string>): Promise<number> {
  const read = await store.read({ applications: ['channel', 'send_status'] });
  const byId = new Map(read.applications!.rows.map((a) => [a.id!, a]));
  const updates: RowUpdate[] = [];
  for (const id of ids) {
    const a = byId.get(id);
    if (!a || s(a, 'channel') !== 'spontaneous' || s(a, 'send_status') !== 'Approval') continue;
    updates.push({ tab: 'applications', id, cells: cells(updates.length) });
  }
  if (updates.length) await store.write(read, updates);
  return updates.length;
}

export function approveSpontaneous(store: SheetStore, ids: string[], now = new Date()): Promise<number> {
  return change(store, ids, (i) => ({
    send_status: 'Pending',
    send_after: toTunisIso(new Date(now.getTime() + FIRST_DELAY_MS + i * GAP_MS)),
    error: '',
  }));
}

export function skipSpontaneous(store: SheetStore, ids: string[]): Promise<number> {
  return change(store, ids, () => ({ send_status: 'Cancelled', error: 'skipped by Selim' }));
}
