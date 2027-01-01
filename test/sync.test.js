'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { readFile, sleep } = require('./helpers/dom');

const SOURCE = ['storage.js', 'sync.js', 'drive.js', 'background.js'].map(readFile).join('\n')
  .replace(/const CLIENT_ID = '.*'/, "const CLIENT_ID = 'test-client'");
const DAY = 24 * 60 * 60 * 1000;
const POPUP = 'chrome-extension://test-extension-id/popup.html';

// Google's side: sign-in and the app's hidden Drive folder.
function createGoogle() {
  const google = {
    files: [], requests: [], signIns: [], email: 'me@example.com', offline: false, signedOut: false, beforeUpload: null,
    content: () => JSON.parse(google.files[0].body),
    async fetch(url, { method = 'GET', body, headers }) {
      if (google.offline) throw new TypeError('Failed to fetch');
      const { pathname, searchParams } = new URL(url);
      google.requests.push(`${method} ${pathname}`);
      const reply = (status, text = '') => new Response(status === 204 ? null : text, { status });
      if (headers.Authorization !== `Bearer ${google.token}`) return reply(401);
      if (pathname.endsWith('/about')) return reply(200, JSON.stringify({ user: { emailAddress: google.email } }));
      const id = pathname.match(/\/files\/(.+)$/)?.[1];
      const file = google.files.find((f) => f.id === id);
      if (id && !file) return reply(404);
      if (method === 'GET' && !id) {
        assert.equal(searchParams.get('spaces'), 'appDataFolder');
        return reply(200, JSON.stringify({ files: google.files.map((f) => ({ id: f.id })) }));
      }
      if (method === 'GET') return reply(200, file.body);
      if (method === 'DELETE') { google.files = google.files.filter((f) => f !== file); return reply(204); }
      if (google.full) return reply(403, '{"error":{"errors":[{"reason":"storageQuotaExceeded"}]}}');
      if (google.beforeUpload) { const hook = google.beforeUpload; google.beforeUpload = null; await hook(); }
      if (method === 'PATCH') { file.body = body; return reply(200, '{}'); }
      const [, metadata, content] = body.split(/--[\w-]+(?:--)?(?:\r\n)?/).map((part) => part.split('\r\n\r\n')[1]?.trim());
      assert.deepEqual(JSON.parse(metadata).parents, ['appDataFolder']);
      google.files.push({ id: `file${google.files.length + 1}`, body: content });
      return reply(200, '{}');
    },
    async signIn({ url, interactive }) {
      const params = new URL(url).searchParams;
      google.signIns.push({ interactive, params });
      if (google.cancel) throw new Error('The user did not approve access.');
      const back = params.get('redirect_uri');
      if (!interactive && google.signedOut) return `${back}#error=interaction_required&state=${params.get('state')}`;
      google.token = `token${google.signIns.length}`;
      return `${back}#access_token=${google.token}&expires_in=3600&state=${params.get('state')}`;
    },
  };
  return google;
}

// One browser with the extension's background script running.
function createBrowser(google, { sync, local, redirect = 'https://test-extension-id.chromiumapp.org/' } = {}) {
  const chrome = createFakeChrome({ sync, local });
  const event = () => { const fns = []; return { addListener: (fn) => fns.push(fn), fns }; };
  const alarms = new Map();
  chrome.identity = { getRedirectURL: () => redirect, launchWebAuthFlow: google.signIn };
  chrome.alarms = {
    onAlarm: event(),
    create: (name, info) => alarms.set(name, info),
    get: async (name) => alarms.get(name),
    clear: async (name) => alarms.delete(name),
  };
  Object.assign(chrome.runtime, { onMessage: event(), onStartup: event(), onInstalled: event() });
  const storage = new Function('chrome', 'fetch', `${SOURCE}\nreturn ytAutoLikeStorage;`)(chrome, google.fetch);
  const send = (message, url = POPUP) => new Promise((resolve) => {
    if (!chrome.runtime.onMessage.fns[0](message, { url }, resolve)) resolve(undefined);
  });
  return {
    chrome, storage, alarms, send,
    connect: () => send({ type: 'drive-connect' }),
    sync: async () => { await sleep(20); return send({ type: 'drive-sync' }); },
    channels: async () => (await storage.listChannels()).map(({ id }) => id).sort(),
    videos: async () => (await storage.listLikedVideos()).map(({ id }) => id).sort(),
  };
}

async function connected(count = 2, ...options) {
  const google = createGoogle();
  const browsers = [];
  for (let i = 0; i < count; i++) {
    browsers.push(createBrowser(google, options[i]));
    const { error, state } = await browsers[i].connect();
    assert.equal(error || state.error, undefined);
  }
  return [google, ...browsers];
}

const like = (browser, id) => browser.storage.addLikedVideo(id, { title: id, channelId: '/@a', channelName: 'A', reason: 'x' });
const channel = (addedAt, more) => ({ name: 'N', addedAt, ...more });

// Every test has its own browsers and Google, so they can run side by side.
describe('Drive sync: merging', { concurrency: true }, () => {
  it('combines both browsers when they connect', async () => {
    const [google, a, b] = await connected(2,
      { sync: { 'channel:/@a': channel(1), settings: { likeAfter: '30' } }, local: { 'video:aaaaaaa': { title: 'T', likedAt: 5 } } },
      { sync: { 'channel:/@b': channel(2), settings: { skipLive: true } }, local: { 'video:bbbbbbb': { title: 'U', likedAt: 6 } } });
    await a.sync();
    for (const browser of [a, b]) {
      assert.deepEqual(await browser.channels(), ['/@a', '/@b']);
      assert.deepEqual(await browser.videos(), ['aaaaaaa', 'bbbbbbb']);
      const settings = await browser.storage.getSettings();
      assert.deepEqual([settings.likeAfter, settings.skipLive], ['30', true]);
    }
    assert.equal(google.files.length, 1);
  });

  it('carries over deletions, and does not bring them back', async () => {
    const [, a, b] = await connected(2, { sync: { 'channel:/@a': channel(1), 'channel:/@b': channel(2) } });
    await like(a, 'aaaaaaa');
    await like(a, 'bbbbbbb');
    await a.sync();
    await b.sync();
    assert.deepEqual(await b.videos(), ['aaaaaaa', 'bbbbbbb']);

    await b.storage.disableChannel('/@a', { optOut: true });
    await b.storage.removeLikedVideo('aaaaaaa');
    await b.sync();
    await a.sync();
    await b.sync();
    for (const browser of [a, b]) {
      assert.deepEqual(await browser.channels(), ['/@b']);
      assert.deepEqual(await browser.videos(), ['bbbbbbb']);
      assert.equal(await browser.storage.isBellOptedOut('/@a'), true);
    }
    await a.storage.clearLikedVideos();
    await a.sync();
    await b.sync();
    assert.deepEqual(await b.videos(), []);
  });

  it('the later choice wins: turned off in one browser, on again in the other', async () => {
    const [, a, b] = await connected(2, { sync: { 'channel:/@a': channel(1) } });
    await a.storage.disableChannel('/@a', { optOut: true });
    await sleep(20);
    await b.storage.disableChannel('/@a', { optOut: true });
    await sleep(20);
    await b.storage.enableChannel('/@a', 'A');
    await b.sync();
    await a.sync();
    await b.sync();
    for (const browser of [a, b]) {
      assert.deepEqual(await browser.channels(), ['/@a']);
      assert.equal(await browser.storage.isBellOptedOut('/@a'), false);
    }
  });

  it('keeps a channel restored from a backup, despite its old date', async () => {
    const [, a, b] = await connected(2, { sync: { 'channel:/@a': channel(1) } });
    const backup = a.storage.parseExport(await a.storage.exportData());
    await a.storage.disableChannel('/@a');
    await a.sync();
    await b.sync();
    assert.deepEqual(await b.channels(), []);
    await a.storage.importData(backup);
    await a.sync();
    await b.sync();
    await a.sync();
    assert.deepEqual(await a.channels(), ['/@a']);
    assert.deepEqual(await b.channels(), ['/@a']);
  });

  it('syncs changed settings, including back to the default, but not a pause', async () => {
    const [google, a, b] = await connected(2, { sync: { settings: { likeShorts: false } } });
    assert.equal((await b.storage.getSettings()).likeShorts, false);
    await b.storage.updateSettings({ likeShorts: true, pausedUntil: 9e15 });
    await b.sync();
    await a.sync();
    const settings = await a.storage.getSettings();
    assert.equal(settings.likeShorts, true);
    assert.equal(settings.pausedUntil, 0);
    assert.doesNotMatch(google.files[0].body, /pausedUntil/);
  });

  it('loses nothing when two browsers upload at the same moment', async () => {
    const [google, a, b] = await connected(2);
    await a.storage.enableChannel('/@a', 'A');
    await b.storage.enableChannel('/@b', 'B');
    google.beforeUpload = () => b.sync(); // b's upload is overwritten by a's
    await a.sync();
    assert.equal(google.content().records['channel:/@b'], undefined);
    await b.sync();
    await a.sync();
    assert.deepEqual(await a.channels(), ['/@a', '/@b']);
    assert.deepEqual(await b.channels(), ['/@a', '/@b']);
  });

  it('joins the files of two browsers that connected at the same moment', async () => {
    const [google, a] = await connected(1, { sync: { 'channel:/@a': channel(1) } });
    google.files.push({ id: 'other', body: JSON.stringify({ format: 1, records: { 'channel:/@b': { at: 2, v: channel(2) } } }) });
    await a.sync();
    assert.equal(google.files.length, 1);
    assert.deepEqual(await a.channels(), ['/@a', '/@b']);
    assert.ok(google.content().records['channel:/@b']);
  });

  it('does not upload when nothing changed', async () => {
    const [google, a, b] = await connected(2, { sync: { 'channel:/@a': channel(1), settings: { minLength: 60 } } });
    await a.sync();
    google.requests.length = 0;
    await b.sync();
    await a.sync();
    assert.deepEqual(google.requests.filter((r) => !r.startsWith('GET')), []);
  });

  it('ignores invalid records, and keeps kinds it does not know', async () => {
    const [google, a] = await connected(1);
    google.files[0].body = JSON.stringify({ format: 1, records: {
      'channel:/@ok': { at: 5, v: channel(5) },
      'channel:javascript:x': { at: 5, v: channel(5) },
      'video:<b>': { at: 5, v: { likedAt: 5 } },
      'setting:likeShorts': { at: 5, v: 'no' },
      'setting:fromTheFuture': { at: 5, v: 1 },
      'channel:/@far': { at: Date.now() + 999 * DAY, gone: true },
    } });
    await a.sync();
    assert.deepEqual(await a.channels(), ['/@ok']);
    const { records } = google.content();
    assert.deepEqual(Object.keys(records).sort(), ['channel:/@far', 'channel:/@ok', 'setting:fromTheFuture']);
    assert.ok(records['channel:/@far'].at <= Date.now());
  });

  it('forgets deletions after half a year', async () => {
    const [google, a] = await connected(1);
    const old = { at: Date.now() - 200 * DAY, gone: true };
    google.files[0].body = JSON.stringify({ format: 1, records: { 'video:aaaaaaa': old } });
    await a.sync();
    assert.deepEqual(google.content().records, {});
  });

  it("syncs the rest when the channels don't fit in this browser", async () => {
    const many = (prefix, n) => Object.fromEntries(Array.from({ length: n }, (_, i) => [`channel:/@${prefix}${i}`, channel(i + 1)]));
    const google = createGoogle();
    const a = createBrowser(google, { sync: many('a', 300), local: { 'video:aaaaaaa': { likedAt: 5 } } });
    const b = createBrowser(google, { sync: many('b', 300) });
    await a.connect();
    const { state } = await b.connect();
    assert.equal(state.error.code, 'channels');
    assert.equal((await b.channels()).length, 300);
    assert.deepEqual(await b.videos(), ['aaaaaaa']);
    assert.equal(Object.keys(google.content().records).length, 601);
  });
});

describe('Drive sync: account and errors', { concurrency: true }, () => {
  it('asks only for the hidden app folder, and keeps the token out of saved storage', async () => {
    const [google, a] = await connected(1);
    const { params, interactive } = google.signIns[0];
    assert.equal(interactive, true);
    assert.equal(params.get('scope'), 'https://www.googleapis.com/auth/drive.appdata');
    assert.equal(params.get('redirect_uri'), 'https://test-extension-id.chromiumapp.org/');
    assert.doesNotMatch(JSON.stringify([a.chrome.storage.local.dump(), a.chrome.storage.sync.dump()]), /token\d/);
  });

  it('uses the redirect address Google accepts in Firefox', async () => {
    const [google] = await connected(1, { redirect: 'https://abc123.extensions.allizom.org/' });
    assert.equal(google.signIns[0].params.get('redirect_uri'), 'http://127.0.0.1/mozoauth2/abc123');
  });

  it('stays disconnected when sign-in is cancelled', async () => {
    const google = createGoogle();
    google.cancel = true;
    const { state, error } = await createBrowser(google).connect();
    assert.equal(state, null);
    assert.equal(error.code, 'cancelled');
  });

  it('renews an expired token silently, for the same account', async () => {
    const [google, a] = await connected(1);
    google.token = 'revoked';
    const { state } = await a.sync();
    assert.equal(state.error, undefined);
    const last = google.signIns.at(-1);
    assert.deepEqual([last.interactive, last.params.get('prompt'), last.params.get('login_hint')], [false, 'none', 'me@example.com']);
  });

  it('asks to sign in again, and until then leaves Google alone', async () => {
    const [google, a] = await connected(1);
    google.token = 'revoked';
    google.signedOut = true;
    assert.equal((await a.sync()).state.error.code, 'auth');
    const before = google.signIns.length;
    a.chrome.alarms.onAlarm.fns[0]({ name: 'drive-hourly' });
    await sleep(50);
    assert.equal(google.signIns.length, before);
    assert.equal((await a.connect()).state.error, undefined);
  });

  it('reports being offline or a full Drive, and recovers', async () => {
    const [google, a] = await connected(1);
    google.offline = true;
    assert.equal((await a.sync()).state.error.code, 'network');
    google.offline = false;
    google.full = true;
    await a.storage.enableChannel('/@a', 'A');
    assert.equal((await a.sync()).state.error.code, 'full');
    google.full = false;
    assert.equal((await a.sync()).state.error, undefined);
    assert.ok(google.content().records['channel:/@a']);
  });

  it("doesn't touch a copy made by a newer version", async () => {
    const [google, a] = await connected(1);
    google.files[0].body = '{"format":2}';
    assert.equal((await a.sync()).state.error.code, 'newer');
    assert.equal(google.files[0].body, '{"format":2}');
  });

  it('disconnecting keeps the data here, and deletes the copy only if asked', async () => {
    const [google, a] = await connected(1, { sync: { 'channel:/@a': channel(1) } });
    await a.send({ type: 'drive-disconnect', deleteCopy: false });
    assert.equal(google.files.length, 1);
    assert.equal(a.alarms.size, 0);
    await a.connect();
    const { state } = await a.send({ type: 'drive-disconnect', deleteCopy: true });
    assert.equal(state, null);
    assert.equal(google.files.length, 0);
    assert.deepEqual(await a.channels(), ['/@a']);
    assert.deepEqual(Object.keys(a.chrome.storage.local.dump()), []);
  });

  it('syncs a minute after a change, but only while connected', async () => {
    const google = createGoogle();
    const a = createBrowser(google);
    await a.storage.enableChannel('/@a', 'A');
    await sleep(30);
    assert.equal(a.alarms.size, 0);
    assert.equal(google.requests.length + google.signIns.length, 0);
    await a.connect();
    await a.storage.enableChannel('/@b', 'B');
    await sleep(30);
    assert.deepEqual(a.alarms.get('drive-soon'), { delayInMinutes: 1 });
  });

  it('takes commands from the popup, not from web pages', async () => {
    const [, a] = await connected(1);
    assert.equal(await a.send({ type: 'drive-disconnect' }, 'https://www.youtube.com/'), undefined);
    assert.ok((await a.send({ type: 'drive-status' })).state);
  });
});
