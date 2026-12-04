/** Run from the repo root: node --import tsx --test "web/lib/server/*.test.ts" */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FakeSheet } from './fakeSheet';
import { HttpError } from './http';
import { SheetStore } from './sheetCore';
import { approveSpontaneous, listSpontaneous, parseIds, parseView, skipSpontaneous } from './spontaneous';

function fixture() {
  return new FakeSheet({
    applications: [
      { id: 'sp-1', channel: 'spontaneous', company: 'Acme', to_email: 'rh@acme.tn', language: 'fr', subject: 'S1', body: 'B1', send_status: 'Approval', queued_at: '2026-12-04T09:00:00+01:00' },
      { id: 'sp-2', channel: 'spontaneous', company: 'Beta', to_email: 'jobs@beta.tn', language: 'en', subject: 'S2', body: 'B2', send_status: 'Approval', queued_at: '2026-12-04T08:00:00+01:00' },
      { id: 'sp-3', channel: 'spontaneous', company: 'Gamma', to_email: 'rh@gamma.tn', send_status: 'Sent', sent_at: '2026-12-03T10:00:00+01:00' },
      { id: 'a-job', channel: 'email', company: 'Delta', to_email: 'rh@delta.tn', send_status: 'Approval' }, // not spontaneous
    ],
    contacts: [{ id: 'c1', email: 'RH@acme.tn', website: 'https://acme.tn', city: 'Sousse', source_url: 'https://acme.tn/contact', origin: 'public' }],
  });
}

test('listSpontaneous: only spontaneous rows of the view, joined with the contact, oldest draft first', async () => {
  const store = new SheetStore(fixture());
  const waiting = await listSpontaneous(store, 'approval');
  assert.deepEqual(waiting.map((i) => i.id), ['sp-2', 'sp-1']);
  const acme = waiting.find((i) => i.id === 'sp-1')!;
  assert.equal(acme.city, 'Sousse');
  assert.equal(acme.emailSourceUrl, 'https://acme.tn/contact');
  assert.equal(acme.language, 'fr');
  assert.deepEqual((await listSpontaneous(store, 'sent')).map((i) => i.id), ['sp-3']);
});

test('approve: Approval -> Pending with staggered send_after; other rows untouched; repeat is a no-op', async () => {
  const fake = fixture();
  const store = new SheetStore(fake);
  const now = new Date('2026-12-04T10:00:00+01:00');
  assert.equal(await approveSpontaneous(store, ['sp-1', 'sp-2', 'sp-3', 'a-job', 'nope'], now), 2);
  const queued = await listSpontaneous(store, 'queued');
  assert.deepEqual(queued.map((i) => i.id).sort(), ['sp-1', 'sp-2']);
  const grid = fake.grids.get('applications')!;
  const col = (n: string) => grid[0]!.indexOf(n);
  const after = grid.slice(1).filter((r) => r[col('send_status')] === 'Pending').map((r) => r[col('send_after')]);
  assert.deepEqual(after, ['2026-12-04T10:10:00+01:00', '2026-12-04T10:30:00+01:00']);
  assert.equal(grid.find((r) => r[0] === 'a-job')![col('send_status')], 'Approval');
  assert.equal(await approveSpontaneous(store, ['sp-1'], now), 0);
});

test('skip: Approval -> Cancelled', async () => {
  const store = new SheetStore(fixture());
  assert.equal(await skipSpontaneous(store, ['sp-2']), 1);
  assert.deepEqual((await listSpontaneous(store, 'skipped')).map((i) => i.id), ['sp-2']);
});

test('input checks', () => {
  assert.equal(parseView(null), 'approval');
  assert.throws(() => parseView('all'), HttpError);
  assert.deepEqual(parseIds({ ids: ['a-1', 'a-1', 'b'] }), ['a-1', 'b']);
  assert.throws(() => parseIds({ ids: [] }), HttpError);
  assert.throws(() => parseIds({ ids: ['bad id!'] }), HttpError);
});
