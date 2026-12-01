import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AppsScriptError, appsScriptConfigured, callAppsScript } from './appsScript.js';

const ENV = { APPS_SCRIPT_URL: 'https://script.google.com/macros/s/ABC/exec', APPS_SCRIPT_TOKEN: 'secret-token-123' };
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

test('appsScriptConfigured needs both env vars', () => {
  assert.equal(appsScriptConfigured({}), false);
  assert.equal(appsScriptConfigured({ APPS_SCRIPT_URL: ENV.APPS_SCRIPT_URL, APPS_SCRIPT_TOKEN: ' ' }), false);
  assert.equal(appsScriptConfigured(ENV), true);
});

test('missing env: throws before any request', async () => {
  const { fn, calls } = fakeFetch([]);
  await assert.rejects(callAppsScript('listAlerts', {}, { fetch: fn, env: {} }), AppsScriptError);
  assert.equal(calls.length, 0);
});

test('POST { ...payload, token, action }, follow the 302 with a GET, return the JSON body', async () => {
  const { fn, calls } = fakeFetch([redirect(), json({ ok: true, messages: [{ id: 'm1' }] })]);
  // a payload cannot override token or action
  const res = await callAppsScript<{ messages: Array<{ id: string }> }>(
    'listAlerts',
    { maxMessages: 5, token: 'evil', action: 'uploadPdf' },
    { fetch: fn, env: ENV, sleep: noSleep },
  );
  assert.deepEqual(res, { ok: true, messages: [{ id: 'm1' }] });
  const [post, get] = calls as [Call, Call];
  assert.equal(post.url, ENV.APPS_SCRIPT_URL);
  assert.equal(post.init.method, 'POST');
  assert.equal(post.init.redirect, 'manual');
  assert.deepEqual(JSON.parse(String(post.init.body)), { maxMessages: 5, token: ENV.APPS_SCRIPT_TOKEN, action: 'listAlerts' });
  assert.equal(get.url, ECHO);
  assert.equal(get.init.method, 'GET');
  assert.equal(get.init.body, undefined);
});

test('a direct 200 JSON (no redirect) also works; relative Location is resolved', async () => {
  const a = fakeFetch([json({ ok: true, acked: 2 })]);
  assert.equal((await callAppsScript<{ acked: number }>('ackAlerts', { messageIds: ['a', 'b'] }, { fetch: a.fn, env: ENV })).acked, 2);
  const b = fakeFetch([redirect('/macros/echo?k=1'), json({ ok: true })]);
  await callAppsScript('ackAlerts', {}, { fetch: b.fn, env: ENV, sleep: noSleep });
  assert.equal(b.calls[1]!.url, 'https://script.google.com/macros/echo?k=1');
});

test('{ok:false} throws, is not retried and never leaks the token', async () => {
  const { fn, calls } = fakeFetch([redirect(), json({ ok: false, error: 'unauthorized' })]);
  await assert.rejects(callAppsScript('listAlerts', {}, { fetch: fn, env: ENV, sleep: noSleep }), (err: Error) => {
    assert.ok(err instanceof AppsScriptError);
    assert.match(err.message, /listAlerts.*unauthorized/);
    assert.doesNotMatch(err.message, /secret-token-123|script\.google\.com/);
    return true;
  });
  assert.equal(calls.length, 2);
});

test('5xx / network errors are retried (2 retries max); 4xx and HTML pages are not', async () => {
  const ok = fakeFetch([json({}, 503), () => Promise.reject(new TypeError('fetch failed')), redirect(), json({ ok: true })]);
  await callAppsScript('listAlerts', {}, { fetch: ok.fn, env: ENV, sleep: noSleep });
  assert.equal(ok.calls.filter((c) => c.init.method === 'POST').length, 3);

  const ko = fakeFetch([json({}, 502), json({}, 502), json({}, 502)]);
  await assert.rejects(callAppsScript('listAlerts', {}, { fetch: ko.fn, env: ENV, sleep: noSleep }), /HTTP 502/);
  assert.equal(ko.calls.length, 3);

  const net = fakeFetch([0, 1, 2].map(() => () => Promise.reject(new TypeError('fetch failed'))));
  await assert.rejects(callAppsScript('listAlerts', {}, { fetch: net.fn, env: ENV, sleep: noSleep }), (err: Error) => {
    assert.match(err.message, /failed after 3 attempts \(TypeError: fetch failed\)/);
    assert.doesNotMatch(err.message, /secret-token-123/);
    return true;
  });

  const forbidden = fakeFetch([json({}, 403)]);
  await assert.rejects(callAppsScript('listAlerts', {}, { fetch: forbidden.fn, env: ENV, sleep: noSleep }), /HTTP 403/);
  assert.equal(forbidden.calls.length, 1);

  const html = fakeFetch([redirect(), () => new Response('<html><title>Error</title></html>', { status: 200 })]);
  await assert.rejects(callAppsScript('listAlerts', {}, { fetch: html.fn, env: ENV, sleep: noSleep }), /non-JSON \(Error\)/);
  assert.equal(html.calls.length, 2);
});

test('a failing GET leg retries only the GET', async () => {
  const { fn, calls } = fakeFetch([redirect(), json({}, 500), json({ ok: true, n: 1 })]);
  assert.equal((await callAppsScript<{ n: number }>('ackAlerts', {}, { fetch: fn, env: ENV, sleep: noSleep })).n, 1);
  assert.deepEqual(
    calls.map((c) => c.init.method),
    ['POST', 'GET', 'GET'],
  );
});
