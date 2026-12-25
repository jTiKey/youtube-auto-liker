'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { readFile, sleep } = require('./helpers/dom');

const SOURCE = readFile('storage.js');
const DEFAULTS = {
  bellAutoLike: true, language: '', likeAfter: '0', likeShorts: true, skipLive: false, minLength: 0, pausedUntil: 0,
};

// Loads a fresh copy of storage.js with the given fake chrome and a clock the
// test controls (clock.now = <ms>).
function loadStorage(chrome) {
  const clock = { now: 1_000_000 };
  class FakeDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])); }
    static now() { return clock.now; }
  }
  const storage = new Function('chrome', 'crypto', 'Date', `${SOURCE}\nreturn ytAutoLikeStorage;`)(
    chrome, globalThis.crypto, FakeDate
  );
  return { storage, clock };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

describe('channels', () => {
  let chrome;
  let storage;
  let clock;
  beforeEach(() => {
    chrome = createFakeChrome();
    ({ storage, clock } = loadStorage(chrome));
  });

  it('enables, checks and disables a channel in sync storage', async () => {
    assert.equal(await storage.isChannelEnabled('/@alpha'), false);
    await storage.enableChannel('/@alpha', 'Alpha');
    assert.equal(await storage.isChannelEnabled('/@alpha'), true);
    assert.deepEqual(chrome.storage.sync.dump(), { 'channel:/@alpha': { name: 'Alpha', addedAt: 1_000_000 } });

    await storage.disableChannel('/@alpha');
    assert.equal(await storage.isChannelEnabled('/@alpha'), false);
    assert.deepEqual(chrome.storage.sync.dump(), {});
  });

  it('lists channels newest first and ignores other sync keys', async () => {
    await storage.enableChannel('/@old', 'Old');
    clock.now += 1000;
    await storage.enableChannel('/channel/UC123', 'New');
    await storage.updateSettings({ bellAutoLike: true });

    assert.deepEqual(await storage.listChannels(), [
      { id: '/channel/UC123', name: 'New', addedAt: 1_001_000 },
      { id: '/@old', name: 'Old', addedAt: 1_000_000 },
    ]);
  });

  it('reports channel changes from sync storage only', async () => {
    const seen = [];
    storage.onChannelsChanged((id) => seen.push(id));
    await storage.enableChannel('/@alpha', 'Alpha');
    await storage.disableChannel('/@alpha');
    await storage.updateSettings({ bellAutoLike: true }); // not a channel
    await new Promise((resolve) => chrome.storage.local.set({ 'channel:/@x': {} }, resolve)); // wrong area
    await sleep(5);
    assert.deepEqual(seen, ['/@alpha', '/@alpha']);
  });

  it('remembers channels the bell turned on', async () => {
    await storage.enableChannel('/@bell', 'Bell', { source: 'bell' });
    assert.deepEqual(chrome.storage.sync.data.get('channel:/@bell'), { name: 'Bell', addedAt: 1_000_000, source: 'bell' });
    assert.equal((await storage.listChannels())[0].source, 'bell');
  });

  it('records the user turning a channel off, and clears it when turned on', async () => {
    await storage.enableChannel('/@alpha', 'Alpha');
    await storage.disableChannel('/@alpha', { optOut: true });
    assert.equal(await storage.isBellOptedOut('/@alpha'), true);
    assert.deepEqual(await storage.listChannels(), [], 'opt-outs are not channels');

    await storage.enableChannel('/@alpha', 'Alpha');
    assert.equal(await storage.isBellOptedOut('/@alpha'), false);
  });

  it('does not record an opt-out unless asked', async () => {
    await storage.enableChannel('/@alpha', 'Alpha');
    await storage.disableChannel('/@alpha');
    assert.deepEqual(chrome.storage.sync.dump(), {});
  });

  it('rejects with chrome.runtime.lastError when storage fails', async () => {
    chrome.storage.sync.failNext = 'boom';
    await assert.rejects(storage.enableChannel('/@alpha', 'Alpha'), { message: 'boom' });
    // The failure doesn't stick.
    await storage.enableChannel('/@alpha', 'Alpha');
    assert.equal(await storage.isChannelEnabled('/@alpha'), true);
  });
});

describe('settings', () => {
  it('defaults bellAutoLike to true and merges updates', async () => {
    const chrome = createFakeChrome();
    const { storage } = loadStorage(chrome);
    assert.deepEqual(await storage.getSettings(), { ...DEFAULTS, bellAutoLike: true });
    assert.deepEqual(await storage.updateSettings({ bellAutoLike: false }), { ...DEFAULTS, bellAutoLike: false });
    assert.deepEqual(await storage.getSettings(), { ...DEFAULTS, bellAutoLike: false });
    assert.deepEqual(chrome.storage.sync.dump(), { settings: { ...DEFAULTS, bellAutoLike: false } });
  });

  it('reports settings changes with defaults filled in', async () => {
    const chrome = createFakeChrome();
    const { storage } = loadStorage(chrome);
    const seen = [];
    storage.onSettingsChanged((settings) => seen.push(settings));
    await storage.updateSettings({ bellAutoLike: false });
    await new Promise((resolve) => chrome.storage.sync.set({ settings: {} }, resolve)); // older shape
    await storage.enableChannel('/@a', 'A'); // not a settings change
    await sleep(5);
    assert.deepEqual(seen, [{ ...DEFAULTS, bellAutoLike: false }, { ...DEFAULTS, bellAutoLike: true }]);
  });

  it('keeps defaults for settings saved by an older version', async () => {
    const chrome = createFakeChrome({ sync: { settings: {} } });
    const { storage } = loadStorage(chrome);
    assert.deepEqual(await storage.getSettings(), { ...DEFAULTS, bellAutoLike: true });
  });
});

describe('history', () => {
  let chrome;
  let storage;
  let clock;
  beforeEach(() => {
    chrome = createFakeChrome({ local: { tutorialSeen: true, installId: 'keep-me' } });
    ({ storage, clock } = loadStorage(chrome));
  });

  const entry = (title) => ({ title, channelId: '/@alpha', channelName: 'Alpha', reason: 'channel is on' });

  it('records liked videos in local storage, not sync', async () => {
    assert.equal(await storage.getLikedVideo('abcdefghijk'), null);
    await storage.addLikedVideo('abcdefghijk', entry('First'));
    assert.deepEqual(await storage.getLikedVideo('abcdefghijk'), { ...entry('First'), likedAt: 1_000_000 });
    assert.deepEqual(chrome.storage.sync.dump(), {});
  });

  it('lists newest first, removes one, and clears only history', async () => {
    await storage.addLikedVideo('video000001', entry('One'));
    clock.now += 10;
    await storage.addLikedVideo('video000002', entry('Two'));
    assert.deepEqual((await storage.listLikedVideos()).map((v) => [v.id, v.title]), [
      ['video000002', 'Two'],
      ['video000001', 'One'],
    ]);

    await storage.removeLikedVideo('video000002');
    assert.deepEqual((await storage.listLikedVideos()).map((v) => v.id), ['video000001']);

    await storage.clearLikedVideos();
    assert.deepEqual(await storage.listLikedVideos(), []);
    assert.deepEqual(chrome.storage.local.dump(), { tutorialSeen: true, installId: 'keep-me' });
  });

  it('does not call remove when there is nothing to clear', async () => {
    await storage.clearLikedVideos();
    assert.equal(chrome.storage.local.calls.filter(([method]) => method === 'remove').length, 0);
  });

  it('reports history changes from local storage only', async () => {
    let count = 0;
    storage.onHistoryChanged(() => { count += 1; });
    await storage.addLikedVideo('abcdefghijk', entry('First'));
    await new Promise((resolve) => chrome.storage.local.set({ tutorialSeen: false }, resolve));
    await storage.enableChannel('/@alpha', 'Alpha');
    await sleep(5);
    assert.equal(count, 1);
  });
});

describe('channel pictures', () => {
  const URL_48 = 'https://yt3.ggpht.com/abc=s48-c-k-c0x00ffffff-no-rj';
  let chrome;
  let storage;
  let requests;
  let respond;
  const realFetch = globalThis.fetch;
  beforeEach(async () => {
    chrome = createFakeChrome();
    ({ storage } = loadStorage(chrome));
    requests = [];
    respond = () => new Response(new Uint8Array([1, 2, 3]), { headers: { 'content-type': 'image/jpeg' } });
    globalThis.fetch = async (url, options) => { requests.push({ url, options }); return respond(); };
    await storage.enableChannel('/@alpha', 'Alpha');
  });
  afterEach(() => { globalThis.fetch = realFetch; });
  const DATA = 'data:image/jpeg;base64,AQID';

  it('keeps a small copy, downloaded once without cookies', async () => {
    await storage.savePicture('/@alpha', URL_48);
    assert.deepEqual(await storage.getPictures(['/@alpha', '/@beta']), { '/@alpha': DATA });
    assert.equal(requests[0].url, 'https://yt3.ggpht.com/abc=s72-c-k-c0x00ffffff-no-rj');
    assert.equal(requests[0].options.credentials, 'omit');
    await storage.savePicture('/@alpha', URL_48.replace('s48', 's900'));
    assert.equal(requests.length, 1, 'another size of the same picture');
    await storage.savePicture('/@alpha', '//yt3.googleusercontent.com/new=s88-c');
    assert.equal(requests.length, 2, 'the channel changed its picture');
  });

  it('skips channels that are off and other addresses', async () => {
    await storage.savePicture('/@beta', URL_48);
    for (const url of [undefined, '', 'https://example.com/a.jpg', 'https://yt3.ggpht.com.example.com/a']) {
      await storage.savePicture('/@alpha', url);
    }
    assert.equal(requests.length, 0);
  });

  it('ignores failed downloads and anything that is not a small image', async () => {
    const responses = [
      () => { throw new TypeError('Failed to fetch'); },
      () => new Response('no', { status: 404, headers: { 'content-type': 'image/jpeg' } }),
      () => new Response('<svg/>', { headers: { 'content-type': 'image/svg+xml' } }),
      () => new Response(new Uint8Array(50000), { headers: { 'content-type': 'image/png' } }),
    ];
    for (respond of responses) await storage.savePicture('/@alpha', URL_48);
    assert.equal(requests.length, responses.length);
    assert.deepEqual(await storage.getPictures(['/@alpha']), {});
  });

  it('is not saved if the channel is turned off during the download', async () => {
    const { headers } = respond();
    respond = () => ({ ok: true, headers, arrayBuffer: async () => { await storage.disableChannel('/@alpha'); return new ArrayBuffer(3); } });
    await storage.savePicture('/@alpha', URL_48);
    assert.equal(chrome.storage.local.data.size, 0);
  });

  it('is deleted with the channel, and left out of exports', async () => {
    await storage.enableChannel('/@beta', 'Beta');
    await storage.savePictures([{ id: '/@alpha', picture: URL_48 }, { id: '/@beta', picture: URL_48 }]);
    assert.doesNotMatch(JSON.stringify(await storage.exportData()), /data:image/);
    await storage.disableChannel('/@alpha');
    assert.deepEqual(Object.keys(await storage.getPictures(['/@alpha', '/@beta'])), ['/@beta']);
    await storage.updateChannels({ remove: [{ id: '/@beta' }] });
    assert.deepEqual(await storage.getPictures(['/@beta']), {});
  });

  it('prunes pictures of channels turned off in another browser', async () => {
    await storage.savePicture('/@alpha', URL_48);
    await storage.prunePictures();
    assert.ok(chrome.storage.local.data.has('picture:/@alpha'));
    await new Promise((resolve) => chrome.storage.sync.remove('channel:/@alpha', resolve));
    await storage.prunePictures();
    assert.equal(chrome.storage.local.data.has('picture:/@alpha'), false);
  });
});

describe('install ID', () => {
  it('creates a random UUID once and then keeps it', async () => {
    const chrome = createFakeChrome();
    const { storage } = loadStorage(chrome);
    const id = await storage.getInstallId();
    assert.match(id, UUID_RE);
    assert.equal(await storage.getInstallId(), id);
    assert.equal(chrome.storage.local.data.get('installId'), id);
  });

  it('differs between installs', async () => {
    const a = await loadStorage(createFakeChrome()).storage.getInstallId();
    const b = await loadStorage(createFakeChrome()).storage.getInstallId();
    assert.notEqual(a, b);
  });

  it('reuses a stored ID', async () => {
    const { storage } = loadStorage(createFakeChrome({ local: { installId: 'existing-id' } }));
    assert.equal(await storage.getInstallId(), 'existing-id');
  });
});

describe('exportData', () => {
  it('exports everything with app, format, version and install ID', async () => {
    const chrome = createFakeChrome({ version: '2.3' });
    const { storage } = loadStorage(chrome);
    await storage.enableChannel('/@alpha', 'Alpha');
    await storage.addLikedVideo('abcdefghijk', { title: 'T', channelId: '/@alpha', channelName: 'Alpha', reason: 'r' });
    await storage.updateSettings({ bellAutoLike: true });
    await new Promise((resolve) => chrome.storage.local.set({ tutorialSeen: true }, resolve));

    const data = await storage.exportData();
    assert.deepEqual(data, {
      app: 'youtube-auto-like',
      format: 1,
      exportedAt: new Date(1_000_000).toISOString(),
      extensionVersion: '2.3',
      installId: await storage.getInstallId(),
      settings: { ...DEFAULTS, bellAutoLike: true },
      tutorialSeen: true,
      channels: [{ id: '/@alpha', name: 'Alpha', addedAt: 1_000_000 }],
      history: [{ id: 'abcdefghijk', title: 'T', channelId: '/@alpha', channelName: 'Alpha', reason: 'r', likedAt: 1_000_000 }],
      bellOptOuts: [],
    });
    // It must survive a trip through a JSON file.
    assert.deepEqual(JSON.parse(JSON.stringify(data)), data);
  });

  it('exports an empty install as empty lists', async () => {
    const { storage } = loadStorage(createFakeChrome());
    const data = await storage.exportData();
    assert.deepEqual([data.channels, data.history, data.tutorialSeen], [[], [], false]);
    assert.deepEqual(data.settings, { ...DEFAULTS, bellAutoLike: true });
  });
});

describe('parseExport', () => {
  const { storage, clock } = loadStorage(createFakeChrome());
  const base = { app: 'youtube-auto-like', format: 1 };

  it('rejects files that are not an export', () => {
    for (const data of [null, 'text', 42, [], {}, { app: 'something-else', format: 1 }]) {
      assert.throws(() => storage.parseExport(data), { message: 'This file is not a YouTube Auto-Like export.' });
    }
  });

  it('rejects exports from a newer format, or without a valid format', () => {
    for (const format of [2, 99, '1', 1.5, undefined, null]) {
      assert.throws(() => storage.parseExport({ ...base, format }), /newer version/);
    }
  });

  it('accepts a minimal export with empty lists', () => {
    assert.deepEqual(storage.parseExport(base), {
      installId: '', exportedAt: '', settings: {}, tutorialSeen: false, channels: [], history: [], bellOptOuts: [],
    });
  });

  it('keeps valid channel IDs and drops anything else', () => {
    const valid = ['/@alpha', '/@Mixed.Case-_1', '/channel/UCabc123', '/c/legacy', '/user/old'];
    const invalid = [
      'javascript:alert(1)', '@alpha', '/alpha', '/@', '/@a/videos', '/@a b', '/channel/', '/watch',
      `/@${'x'.repeat(101)}`, 'https://evil.example/@a', 42, null,
    ];
    const parsed = storage.parseExport({
      ...base,
      channels: [...valid, ...invalid].map((id) => ({ id, name: 'N', addedAt: 5 })).concat([null, 'str']),
    });
    assert.deepEqual(parsed.channels.map((c) => c.id), valid);
  });

  it('keeps valid video IDs and drops anything else', () => {
    const parsed = storage.parseExport({
      ...base,
      history: [
        { id: 'dQw4w9WgXcQ' }, { id: 'a-b_c1' }, { id: '<script>' }, { id: 'short' },
        { id: 'x'.repeat(21) }, { id: 'abc def ghi' }, { id: 123 }, {}, null,
      ],
    });
    assert.deepEqual(parsed.history.map((v) => v.id), ['dQw4w9WgXcQ', 'a-b_c1']);
  });

  it('cleans up names, titles and times', () => {
    clock.now = 5_000_000; // invalid times are replaced with "now"
    const parsed = storage.parseExport({
      ...base,
      channels: [
        { id: '/@noname', addedAt: -1 },
        { id: '/@long', name: 'n'.repeat(500), addedAt: 1234 },
        { id: '/@obj', name: { evil: true }, addedAt: 'yesterday' },
      ],
      history: [{ id: 'dQw4w9WgXcQ', title: 't'.repeat(500), channelId: 7, reason: 'r'.repeat(100), likedAt: Infinity }],
    });
    const [noname, long, obj] = parsed.channels;
    assert.equal(noname.name, '/@noname'); // falls back to the ID
    assert.equal(noname.addedAt, 5_000_000);
    assert.deepEqual(long, { id: '/@long', name: 'n'.repeat(300), addedAt: 1234 });
    assert.equal(obj.name, '/@obj');
    assert.equal(obj.addedAt, 5_000_000);

    const [video] = parsed.history;
    assert.equal(video.title.length, 300);
    assert.equal(video.channelId, '');
    assert.equal(video.channelName, '');
    assert.equal(video.reason.length, 60);
    assert.equal(video.likedAt, 5_000_000);
  });

  it('keeps only known settings with the right type', () => {
    assert.deepEqual(storage.parseExport({ ...base, settings: { bellAutoLike: true, extra: 1 } }).settings, { bellAutoLike: true });
    assert.deepEqual(storage.parseExport({ ...base, settings: { bellAutoLike: 'yes' } }).settings, {});
    assert.deepEqual(storage.parseExport({ ...base, settings: 'nope' }).settings, {});
  });

  it('keeps the bell source and valid opt-outs', () => {
    const parsed = storage.parseExport({
      ...base,
      channels: [{ id: '/@a', source: 'bell' }, { id: '/@b', source: 'evil' }],
      bellOptOuts: ['/@c', '/@c', 'nope', 5],
    });
    assert.equal(parsed.channels[0].source, 'bell');
    assert.equal('source' in parsed.channels[1], false);
    assert.deepEqual(parsed.bellOptOuts, ['/@c']);
  });

  it('only accepts tutorialSeen: true exactly', () => {
    assert.equal(storage.parseExport({ ...base, tutorialSeen: true }).tutorialSeen, true);
    assert.equal(storage.parseExport({ ...base, tutorialSeen: 'true' }).tutorialSeen, false);
  });

  it('ignores non-array channel and history fields', () => {
    const parsed = storage.parseExport({ ...base, channels: { id: '/@a' }, history: 'abc' });
    assert.deepEqual([parsed.channels, parsed.history], [[], []]);
  });

  it('truncates the install ID', () => {
    assert.equal(storage.parseExport({ ...base, installId: 'i'.repeat(200) }).installId.length, 60);
  });
});

describe('importData', () => {
  let chrome;
  let storage;
  beforeEach(async () => {
    chrome = createFakeChrome();
    ({ storage } = loadStorage(chrome));
    await storage.enableChannel('/@mine', 'Mine');
    await storage.enableChannel('/@shared', 'Local name');
    await storage.addLikedVideo('localvideo1', { title: 'Local', channelId: '/@mine', channelName: 'Mine', reason: 'x' });
    await storage.addLikedVideo('sharedvideo', { title: 'Local copy', channelId: '/@mine', channelName: 'Mine', reason: 'x' });
  });

  const file = (extra = {}) => storage.parseExport({
    app: 'youtube-auto-like',
    format: 1,
    channels: [
      { id: '/@shared', name: 'File name', addedAt: 50 },
      { id: '/@new', name: 'New', addedAt: 60 },
    ],
    history: [
      { id: 'sharedvideo', title: 'File copy', likedAt: 70 },
      { id: 'filevideo01', title: 'From file', channelId: '/@new', channelName: 'New', reason: 'r', likedAt: 80 },
    ],
    ...extra,
  });

  it('merges by default: adds what is missing and keeps existing entries', async () => {
    const result = await storage.importData(file());
    assert.deepEqual(result, { channelsAdded: 1, channelsSkipped: 1, historyAdded: 1, historySkipped: 1 });
    assert.deepEqual((await storage.listChannels()).map((c) => [c.id, c.name]).sort(), [
      ['/@mine', 'Mine'], ['/@new', 'New'], ['/@shared', 'Local name'],
    ]);
    assert.equal((await storage.getLikedVideo('sharedvideo')).title, 'Local copy');
    assert.deepEqual(await storage.getLikedVideo('filevideo01'), {
      title: 'From file', channelId: '/@new', channelName: 'New', reason: 'r', likedAt: 80,
    });
    assert.ok(await storage.getLikedVideo('localvideo1'));
  });

  it('replace swaps channels and history for the file\'s', async () => {
    const result = await storage.importData(file(), { replace: true });
    assert.deepEqual(result, { channelsAdded: 2, channelsSkipped: 0, historyAdded: 2, historySkipped: 0 });
    assert.deepEqual((await storage.listChannels()).map((c) => [c.id, c.name]).sort(), [
      ['/@new', 'New'], ['/@shared', 'File name'],
    ]);
    assert.deepEqual((await storage.listLikedVideos()).map((v) => [v.id, v.title]).sort(), [
      ['filevideo01', 'From file'], ['sharedvideo', 'File copy'],
    ]);
  });

  it('replace keeps the install ID', async () => {
    const id = await storage.getInstallId();
    await storage.importData(file({ installId: 'other-install' }), { replace: true });
    assert.equal(await storage.getInstallId(), id);
  });

  it('is idempotent: importing the same file twice adds nothing the second time', async () => {
    await storage.importData(file());
    const before = [chrome.storage.sync.dump(), chrome.storage.local.dump()];
    const result = await storage.importData(file());
    assert.deepEqual(result, { channelsAdded: 0, channelsSkipped: 2, historyAdded: 0, historySkipped: 2 });
    assert.deepEqual([chrome.storage.sync.dump(), chrome.storage.local.dump()], before);
  });

  it('imports opt-outs, except for channels that end up turned on', async () => {
    const result = await storage.importData(file({ bellOptOuts: ['/@gone', '/@new', '/@mine'] }));
    assert.equal(await storage.isBellOptedOut('/@gone'), true);
    assert.equal(await storage.isBellOptedOut('/@new'), false, 'turned on by the same file');
    assert.equal(await storage.isBellOptedOut('/@mine'), false, 'already on here');
    assert.equal(result.channelsAdded, 1, 'opt-outs are not counted as channels');
  });

  it('replace also clears existing opt-outs', async () => {
    await storage.disableChannel('/@mine', { optOut: true });
    await storage.importData(file(), { replace: true });
    assert.equal(await storage.isBellOptedOut('/@mine'), false);
  });

  it('round-trips opt-outs and bell sources', async () => {
    await storage.enableChannel('/@bellchan', 'Bell', { source: 'bell' });
    await storage.disableChannel('/@mine', { optOut: true });
    const exported = JSON.parse(JSON.stringify(await storage.exportData()));
    const fresh = loadStorage(createFakeChrome()).storage;
    await fresh.importData(fresh.parseExport(exported));
    assert.equal(await fresh.isBellOptedOut('/@mine'), true);
    assert.equal((await fresh.listChannels()).find((c) => c.id === '/@bellchan').source, 'bell');
  });

  it('resetTutorial clears only the tutorial flag', async () => {
    await new Promise((resolve) => chrome.storage.local.set({ tutorialSeen: true }, resolve));
    await storage.resetTutorial();
    assert.equal(chrome.storage.local.data.has('tutorialSeen'), false);
    assert.ok(await storage.getLikedVideo('localvideo1'));
  });

  it('applies settings and the tutorial flag', async () => {
    await storage.importData(file({ settings: { bellAutoLike: true }, tutorialSeen: true }));
    assert.deepEqual(await storage.getSettings(), { ...DEFAULTS, bellAutoLike: true });
    assert.equal(chrome.storage.local.data.get('tutorialSeen'), true);
  });

  it('does not reset the tutorial flag when the file has it unset', async () => {
    await new Promise((resolve) => chrome.storage.local.set({ tutorialSeen: true }, resolve));
    await storage.importData(file({ tutorialSeen: false }));
    assert.equal(chrome.storage.local.data.get('tutorialSeen'), true);
  });

  it('explains the sync item limit when there are too many channels', async () => {
    const channels = Array.from({ length: 520 }, (_, i) => ({ id: `/@c${i}`, name: `C${i}` }));
    await assert.rejects(storage.importData(file({ channels })), /up to 512 items/);
  });

  it('round-trips: an export imported into a fresh install restores everything', async () => {
    await storage.updateSettings({ bellAutoLike: true });
    const exported = JSON.parse(JSON.stringify(await storage.exportData()));

    const fresh = loadStorage(createFakeChrome()).storage;
    await fresh.importData(fresh.parseExport(exported));
    assert.deepEqual(await fresh.listChannels(), await storage.listChannels());
    assert.deepEqual(await fresh.listLikedVideos(), await storage.listLikedVideos());
    assert.deepEqual(await fresh.getSettings(), { ...DEFAULTS, bellAutoLike: true });
  });
});

describe('permanent channel IDs', () => {
  const CID = 'UCaaaaaaaaaaaaaaaaaaaaaa';
  const OTHER = 'UCbbbbbbbbbbbbbbbbbbbbbb';
  const setup = (sync) => {
    const chrome = createFakeChrome({ sync });
    return { chrome, ...loadStorage(chrome) };
  };

  it('adds the ID to a channel saved without one', async () => {
    const { chrome, storage } = setup({ 'channel:/@a': { name: 'A', addedAt: 1 } });
    assert.deepEqual(await storage.getChannel('/@a', CID), { name: 'A', addedAt: 1, cid: CID });
    assert.deepEqual(chrome.storage.sync.dump(), { 'channel:/@a': { name: 'A', addedAt: 1, cid: CID } });
  });

  it('finds a renamed channel and moves it to the new handle', async () => {
    const { chrome, storage } = setup({ 'channel:/@old': { name: 'A', addedAt: 1, source: 'bell', cid: CID } });
    assert.equal((await storage.getChannel('/@new', CID)).source, 'bell');
    assert.deepEqual(chrome.storage.sync.dump(), { 'channel:/@new': { name: 'A', addedAt: 1, source: 'bell', cid: CID } });
  });

  it('finds a channel saved by its /channel/ address', async () => {
    const { chrome, storage } = setup({ [`channel:/channel/${CID}`]: { name: 'A', addedAt: 1 } });
    assert.ok(await storage.getChannel('/@new', CID));
    assert.deepEqual(Object.keys(chrome.storage.sync.dump()), ['channel:/@new']);
  });

  it('finds handles that older versions saved percent-encoded', async () => {
    const { chrome, storage } = setup({ [`channel:${encodeURI('/@あ')}`]: { name: 'A' }, [`bellOff:${encodeURI('/@い')}`]: { at: 1 } });
    assert.ok(await storage.getChannel('/@あ'));
    assert.equal(await storage.isBellOptedOut('/@い'), true);
    assert.ok(chrome.storage.sync.dump()['channel:/@あ']);
    assert.equal(Object.keys(chrome.storage.sync.dump()).length, 2);
  });

  it('ignores a handle that now belongs to another channel', async () => {
    const sync = { 'channel:/@a': { name: 'A', addedAt: 1, cid: CID } };
    const { chrome, storage } = setup(sync);
    assert.equal(await storage.getChannel('/@a', OTHER), null);
    assert.deepEqual(chrome.storage.sync.dump(), sync);
  });

  it('changes nothing with learn: false', async () => {
    const sync = { 'channel:/@a': { name: 'A', addedAt: 1 }, 'channel:/@old': { name: 'B', addedAt: 1, cid: OTHER } };
    const { chrome, storage } = setup(sync);
    assert.ok(await storage.getChannel('/@a', CID, { learn: false }));
    assert.ok(await storage.getChannel('/@new', OTHER, { learn: false }));
    assert.deepEqual(chrome.storage.sync.dump(), sync);
  });

  it('remembers an opt-out through a rename', async () => {
    const { storage } = setup({});
    await storage.disableChannel('/@old', { optOut: true, cid: CID });
    assert.equal(await storage.isBellOptedOut('/@new', CID), true);
    assert.equal(await storage.isBellOptedOut('/@new', OTHER), false);
    assert.equal(await storage.isBellOptedOut('/@new'), false);
  });

  it('turns many channels on and off with few writes', async () => {
    const { chrome, storage } = setup({ 'channel:/@x': { name: 'X' }, 'bellOff:/@a1': { at: 1 } });
    const add = Array.from({ length: 200 }, (_, i) => ({ id: `/@a${i}`, name: `A${i}`, cid: CID }));
    chrome.storage.sync.calls.length = 0;
    await storage.updateChannels({ add, remove: [{ id: '/@x', cid: OTHER }] });
    assert.ok(chrome.storage.sync.calls.length <= 3);
    const dump = chrome.storage.sync.dump();
    assert.equal(Object.keys(dump).filter((k) => k.startsWith('channel:')).length, 200);
    assert.deepEqual(dump['channel:/@a1'], { name: 'A1', addedAt: 1_000_000, cid: CID });
    assert.deepEqual(Object.keys(dump).filter((k) => k.startsWith('bellOff:')), ['bellOff:/@x']);
  });

  it('keeps valid IDs in an import and leaves out a pause', () => {
    const { storage } = setup({});
    const parsed = storage.parseExport({ app: 'youtube-auto-like', format: 1, settings: { pausedUntil: 5, likeAfter: '30' },
      channels: [{ id: '/@a', name: 'A', addedAt: 1, cid: CID }, { id: '/@b', name: 'B', addedAt: 1, cid: 'x' }] });
    assert.deepEqual(parsed.settings, { likeAfter: '30' });
    assert.deepEqual(parsed.channels.map(({ cid }) => cid), [CID, undefined]);
  });
});
