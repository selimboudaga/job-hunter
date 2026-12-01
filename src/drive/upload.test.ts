import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { createDriveUploader, DriveUploadError, sanitizeFileName } from './upload.js';

const ENV = { APPS_SCRIPT_URL: 'https://script.google.com/macros/s/ABC/exec', APPS_SCRIPT_TOKEN: 'secret-token-123' };
const PDF = new TextEncoder().encode('%PDF-1.4\n%fake\n');
const ECHO = 'https://script.googleusercontent.com/macros/echo?user_content_key=xyz';
const noSleep = async () => {};

interface Call {
  url: string;
  init: RequestInit;
}

function fakeFetch(responses: Array<(call: Call) => Response | Promise<Response>>) {
  const calls: Call[] = [];
  const fn = (async (input: string | URL | Request, init: RequestInit = {}) => {
    const call = { url: String(input), init };
    calls.push(call);
    const next = responses.shift();
    if (!next) throw new Error('unexpected fetch');
    return next(call);
  }) as typeof fetch;
  return { fn, calls };
}

const redirect = (location = ECHO) => () => new Response('<HTML>Moved</HTML>', { status: 302, headers: { Location: location } });
const json = (body: unknown, status = 200) => () =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

test('available() is false when env vars are missing', async () => {
  assert.equal(createDriveUploader({ env: {} }).available(), false);
  assert.equal(createDriveUploader({ env: { APPS_SCRIPT_URL: ENV.APPS_SCRIPT_URL } }).available(), false);
  assert.equal(createDriveUploader({ env: { APPS_SCRIPT_TOKEN: 'x', APPS_SCRIPT_URL: ' ' } }).available(), false);
  assert.equal(createDriveUploader({ env: ENV }).available(), true);
  await assert.rejects(createDriveUploader({ env: {} }).upload('a.pdf', PDF), DriveUploadError);
});

test('success: POST JSON, follow the 302 with a GET, return fileId/url', async () => {
  const { fn, calls } = fakeFetch([redirect(), json({ ok: true, fileId: 'F1', url: 'https://drive.google.com/file/d/F1/view' })]);
  const res = await createDriveUploader({ fetch: fn, env: ENV, sleep: noSleep }).upload('Cover letter / Acme.pdf', PDF);
  assert.deepEqual(res, { fileId: 'F1', url: 'https://drive.google.com/file/d/F1/view' });

  assert.equal(calls.length, 2);
  const [post, get] = calls as [Call, Call];
  assert.equal(post.url, ENV.APPS_SCRIPT_URL);
  assert.equal(post.init.method, 'POST');
  assert.equal(post.init.redirect, 'manual');
  const body = JSON.parse(String(post.init.body)) as Record<string, string>;
  assert.equal(body.token, ENV.APPS_SCRIPT_TOKEN);
  assert.equal(body.mimeType, 'application/pdf');
  assert.equal(body.fileName, 'Cover letter - Acme.pdf');
  assert.deepEqual(Buffer.from(body.dataBase64!, 'base64'), Buffer.from(PDF));
  assert.equal(get.url, ECHO);
  assert.equal(get.init.method, 'GET');
  assert.equal(get.init.body, undefined);
});

test('relative Location is resolved; a direct 200 JSON (no redirect) also works', async () => {
  const a = fakeFetch([redirect('/macros/echo?k=1'), json({ ok: true, fileId: 'F2', url: 'u' })]);
  await createDriveUploader({ fetch: a.fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF);
  assert.equal(a.calls[1]!.url, 'https://script.google.com/macros/echo?k=1');

  const b = fakeFetch([json({ ok: true, fileId: 'F3', url: 'u' })]);
  assert.equal((await createDriveUploader({ fetch: b.fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF)).fileId, 'F3');
});

test('{ok:false} is an error, not retried, and never leaks the token', async () => {
  const { fn, calls } = fakeFetch([redirect(), json({ ok: false, error: 'bad token' })]);
  await assert.rejects(createDriveUploader({ fetch: fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF), (err: Error) => {
    assert.ok(err instanceof DriveUploadError);
    assert.match(err.message, /bad token/);
    assert.doesNotMatch(err.message, /secret-token-123/);
    return true;
  });
  assert.equal(calls.length, 2);
});

test('5xx on POST is retried (2 retries max)', async () => {
  const ok = fakeFetch([json({}, 503), json({}, 500), redirect(), json({ ok: true, fileId: 'F4', url: 'u' })]);
  assert.equal((await createDriveUploader({ fetch: ok.fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF)).fileId, 'F4');
  assert.equal(ok.calls.filter((c) => c.init.method === 'POST').length, 3);

  const ko = fakeFetch([json({}, 502), json({}, 502), json({}, 502)]);
  await assert.rejects(createDriveUploader({ fetch: ko.fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF), /HTTP 502/);
  assert.equal(ko.calls.length, 3);
});

test('a failing GET leg retries only the GET (no duplicate POST)', async () => {
  const { fn, calls } = fakeFetch([
    redirect(),
    () => Promise.reject(new TypeError('fetch failed')),
    json({}, 500),
    json({ ok: true, fileId: 'F5', url: 'u' }),
  ]);
  assert.equal((await createDriveUploader({ fetch: fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF)).fileId, 'F5');
  assert.deepEqual(
    calls.map((c) => c.init.method),
    ['POST', 'GET', 'GET', 'GET'],
  );
});

test('4xx and HTML error pages are not retried', async () => {
  const a = fakeFetch([json({}, 403)]);
  await assert.rejects(createDriveUploader({ fetch: a.fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF), /HTTP 403/);
  assert.equal(a.calls.length, 1);

  const b = fakeFetch([redirect(), () => new Response('<html><title>Error</title><body>Script error</body></html>', { status: 200 })]);
  await assert.rejects(createDriveUploader({ fetch: b.fn, env: ENV, sleep: noSleep }).upload('x.pdf', PDF), /non-JSON \(Error\)/);
  assert.equal(b.calls.length, 2);
});

test('rejects empty and oversized PDFs before any request', async () => {
  const { fn, calls } = fakeFetch([]);
  const up = createDriveUploader({ fetch: fn, env: ENV, sleep: noSleep });
  await assert.rejects(up.upload('x.pdf', new Uint8Array()), /out of range/);
  await assert.rejects(up.upload('x.pdf', new Uint8Array(5 * 1024 * 1024)), /out of range/);
  assert.equal(calls.length, 0);
});

test('real Node fetch against a local server: 302 after POST is followed by a GET', async () => {
  const seen: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', (d: Buffer) => (body += d));
    req.on('end', () => {
      seen.push(`${req.method} ${req.url} ${body.length > 0 ? 'body' : 'nobody'}`);
      if (req.url === '/exec') {
        res.writeHead(302, { Location: '/echo?user_content_key=1' }).end();
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ ok: true, fileId: 'L1', url: 'u' }));
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  try {
    const { port } = server.address() as AddressInfo;
    const up = createDriveUploader({ env: { APPS_SCRIPT_URL: `http://127.0.0.1:${port}/exec`, APPS_SCRIPT_TOKEN: 't' } });
    assert.equal((await up.upload('x.pdf', PDF)).fileId, 'L1');
    assert.deepEqual(seen, ['POST /exec body', 'GET /echo?user_content_key=1 nobody']);
  } finally {
    server.close();
  }
});

test('sanitizeFileName', () => {
  assert.equal(sanitizeFileName('Cover letter – Acme/Inc: Dev?.pdf'), 'Cover letter – Acme-Inc- Dev.pdf');
  assert.equal(sanitizeFileName('a\\b\nc'), 'a-b-c.pdf');
  assert.equal(sanitizeFileName('  ../..  '), 'document.pdf');
  const long = sanitizeFileName('x'.repeat(300) + '.PDF');
  assert.equal(long.length, 120);
  assert.ok(long.endsWith('.pdf'));
});
