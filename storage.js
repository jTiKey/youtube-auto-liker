// Shared storage helpers (content scripts and popup).
//
// chrome.storage.sync, so the list follows the user's Chrome profile:
//   "channel:<channel path>" -> { name, addedAt, source?, cid? }   one key per
//                               channel; source "bell" if the bell setting
//                               turned it on; cid is YouTube's permanent
//                               "UC…" ID, to recognise a renamed channel
//   "bellOff:<channel path>" -> { at, cid? }   the user turned auto-like off for
//                               this channel, so the bell won't turn it back on
//   "settings"               -> see DEFAULT_SETTINGS
// One key per channel keeps each item small (sync allows 8 KB per item,
// 512 items in total).
//
// chrome.storage.local, for the history of videos the extension liked (too
// big for sync's 512-item limit; local holds ~10 MB, tens of thousands of
// entries):
//   "video:<videoId>" -> { title, channelId, channelName, likedAt, reason }
const ytAutoLikeStorage = (() => {
  'use strict';

  const CHANNEL_PREFIX = 'channel:';
  const SETTINGS_KEY = 'settings';
  const DEFAULT_SETTINGS = {
    // Also auto-like when the channel's notification bell is set to "All"
    // (popup: Settings tab).
    bellAutoLike: true,
    // Interface language, a _locales folder name; '' follows the browser.
    language: '',
    // How much of a video to watch before it's liked: seconds ("30") or a part
    // of it ("50%"); "0" likes it right away.
    likeAfter: '0',
    likeShorts: true,
    skipLive: false,
    // Videos shorter than this many seconds aren't liked (Shorts excepted).
    minLength: 0,
    // Nothing is liked automatically until this time (ms); 0 when not paused.
    pausedUntil: 0,
  };

  const VIDEO_PREFIX = 'video:';

  function call(area, method, arg) {
    return new Promise((resolve, reject) => {
      chrome.storage[area][method](arg, (result) => {
        if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
        else resolve(result || {});
      });
    });
  }

  const get = (keys) => call('sync', 'get', keys);
  const set = (items) => call('sync', 'set', items);
  const remove = (keys) => call('sync', 'remove', keys);

  const keyFor = (channelId) => CHANNEL_PREFIX + channelId;
  const BELL_OFF_PREFIX = 'bellOff:';
  const bellOffKey = (channelId) => BELL_OFF_PREFIX + channelId;

  async function isChannelEnabled(channelId) {
    return !!(await getChannel(channelId));
  }

  // The permanent ID of a stored entry: saved with it, or part of its path.
  const cidOf = (id, entry) => (entry && entry.cid) || (id.match(/^\/channel\/(UC[\w-]+)$/) || [])[1] || '';

  // { name, addedAt, source?, cid? } if auto-like is on for the channel, else
  // null. With cid (the channel's permanent ID), a channel saved under an
  // earlier handle is found and moved to channelId, and a handle that now
  // belongs to another channel doesn't count. learn: false only looks.
  async function getChannel(channelId, cid, { learn = true } = {}) {
    const key = keyFor(channelId);
    // Older versions saved letters like é or あ percent-encoded.
    const oldKey = keyFor(encodeURI(channelId));
    const stored = await get([key, oldKey]);
    const entry = stored[key] || stored[oldKey] || null;
    if (entry && !stored[key] && learn) {
      try {
        await set({ [key]: entry });
        await remove(oldKey);
      } catch (e) { /* still on under the old spelling */ }
    }
    if (!cid) return entry;
    if (entry) {
      const known = cidOf(channelId, entry);
      if (known === cid) return entry;
      if (!known) {
        if (!learn) return entry;
        const updated = { ...entry, cid };
        await set({ [key]: updated }).catch(() => {}); // only a nicety: try again next time
        return updated;
      }
    }
    const renamed = (await listChannels()).find((c) => c.id !== channelId && cidOf(c.id, c) === cid);
    if (!renamed) return null;
    const { id: oldId, ...moved } = { ...renamed, cid };
    if (!learn) return moved;
    try {
      await set({ [key]: moved });
      await remove(keyFor(oldId));
    } catch (e) { /* still on under the old handle */ }
    return moved;
  }

  // source: "bell" when the bell setting turned the channel on. Turning a
  // channel on also clears any earlier "turned off by the user" mark.
  async function enableChannel(channelId, name, { source, cid } = {}) {
    const entry = { name, addedAt: Date.now() };
    if (source) entry.source = source;
    if (cid) entry.cid = cid;
    await set({ [keyFor(channelId)]: entry });
    await remove(bellOffKey(channelId));
  }

  // optOut: the user turned it off, so the bell must not turn it back on.
  async function disableChannel(channelId, { optOut = false, cid } = {}) {
    await remove(keyFor(channelId));
    if (optOut) await set({ [bellOffKey(channelId)]: { at: Date.now(), ...(cid ? { cid } : {}) } });
  }

  // Turns many channels on and off at once: sync storage limits the number of
  // writes, so they're saved together. add: [{ id, name, cid? }], remove:
  // [{ id, cid? }] (the user's choice, so the bell won't turn them back on).
  async function updateChannels({ add = [], remove: off = [] }) {
    const now = Date.now();
    if (off.length) await remove(off.map(({ id }) => keyFor(id)));
    const items = {};
    add.forEach(({ id, name, cid }) => { items[keyFor(id)] = { name, addedAt: now, ...(cid ? { cid } : {}) }; });
    off.forEach(({ id, cid }) => { items[bellOffKey(id)] = { at: now, ...(cid ? { cid } : {}) }; });
    if (Object.keys(items).length) await set(items);
    if (add.length) await remove(add.map(({ id }) => bellOffKey(id)));
  }

  async function isBellOptedOut(channelId, cid) {
    const keys = [bellOffKey(channelId), bellOffKey(encodeURI(channelId))]; // see getChannel
    if (Object.keys(await get(keys)).length) return true;
    if (!cid) return false;
    return Object.entries(await get(null))
      .some(([k, value]) => k.startsWith(BELL_OFF_PREFIX) && value && value.cid === cid);
  }

  async function listBellOptOuts() {
    return Object.keys(await get(null))
      .filter((key) => key.startsWith(BELL_OFF_PREFIX))
      .map((key) => key.slice(BELL_OFF_PREFIX.length));
  }

  // [{ id, name, addedAt }], newest first.
  async function listChannels() {
    const all = await get(null);
    return Object.entries(all)
      .filter(([key]) => key.startsWith(CHANNEL_PREFIX))
      .map(([key, value]) => ({ id: key.slice(CHANNEL_PREFIX.length), ...value }))
      .sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  }

  async function getSettings() {
    const stored = (await get(SETTINGS_KEY))[SETTINGS_KEY];
    return { ...DEFAULT_SETTINGS, ...stored };
  }

  async function updateSettings(patch) {
    const settings = { ...(await getSettings()), ...patch };
    await set({ [SETTINGS_KEY]: settings });
    return settings;
  }

  // callback(settings) whenever the settings change.
  function onSettingsChanged(callback) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'sync' && changes[SETTINGS_KEY]) {
        callback({ ...DEFAULT_SETTINGS, ...changes[SETTINGS_KEY].newValue });
      }
    });
  }

  // ---- History of videos liked by the extension (storage.local) ----------

  const videoKey = (videoId) => VIDEO_PREFIX + videoId;

  async function getLikedVideo(videoId) {
    const key = videoKey(videoId);
    return (await call('local', 'get', key))[key] || null;
  }

  function addLikedVideo(videoId, { title, channelId, channelName, reason }) {
    return call('local', 'set', {
      [videoKey(videoId)]: { title, channelId, channelName, reason, likedAt: Date.now() },
    });
  }

  function removeLikedVideo(videoId) {
    return call('local', 'remove', videoKey(videoId));
  }

  // [{ id, title, channelId, channelName, likedAt, reason }], newest first.
  async function listLikedVideos() {
    const all = await call('local', 'get', null);
    return Object.entries(all)
      .filter(([key]) => key.startsWith(VIDEO_PREFIX))
      .map(([key, value]) => ({ id: key.slice(VIDEO_PREFIX.length), ...value }))
      .sort((a, b) => (b.likedAt || 0) - (a.likedAt || 0));
  }

  async function clearLikedVideos() {
    const all = await call('local', 'get', null);
    const keys = Object.keys(all).filter((key) => key.startsWith(VIDEO_PREFIX));
    if (keys.length) await call('local', 'remove', keys);
  }

  // callback() whenever the history changes.
  function onHistoryChanged(callback) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && Object.keys(changes).some((key) => key.startsWith(VIDEO_PREFIX))) {
        callback();
      }
    });
  }

  // callback(channelId) whenever any channel is added or removed.
  function onChannelsChanged(callback) {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'sync') return;
      Object.keys(changes)
        .filter((key) => key.startsWith(CHANNEL_PREFIX))
        .forEach((key) => callback(key.slice(CHANNEL_PREFIX.length)));
    });
  }

  // ---- Install ID (storage.local) -------------------------------------------
  // A random ID for this install, created on first use. It only labels
  // exports so the user can tell where a backup came from; it is never sent
  // anywhere.

  const INSTALL_ID_KEY = 'installId';

  async function getInstallId() {
    const stored = (await call('local', 'get', INSTALL_ID_KEY))[INSTALL_ID_KEY];
    if (stored) return stored;
    const id = crypto.randomUUID();
    await call('local', 'set', { [INSTALL_ID_KEY]: id });
    return id;
  }

  // ---- Export / import --------------------------------------------------------

  const EXPORT_APP = 'youtube-auto-like';
  const EXPORT_FORMAT = 1;
  const TUTORIAL_KEY = 'tutorialSeen'; // owned by tutorial.js
  const CHANNEL_ID_RE = /^\/(@[^/\s]{1,100}|(channel|c|user)\/[^/\s]{1,100})$/;
  const CID_RE = /^UC[\w-]{10,40}$/;
  const VIDEO_ID_RE = /^[\w-]{6,20}$/;

  const text = (value, max = 300) => (typeof value === 'string' ? value.slice(0, max) : '');
  const time = (value) => (Number.isFinite(value) && value > 0 ? value : Date.now());

  async function exportData() {
    const [installId, settings, channels, history, local, bellOptOuts] = await Promise.all([
      getInstallId(),
      getSettings(),
      listChannels(),
      listLikedVideos(),
      call('local', 'get', TUTORIAL_KEY),
      listBellOptOuts(),
    ]);
    return {
      app: EXPORT_APP,
      format: EXPORT_FORMAT,
      exportedAt: new Date().toISOString(),
      extensionVersion: chrome.runtime.getManifest().version,
      installId,
      settings,
      tutorialSeen: !!local[TUTORIAL_KEY],
      channels,
      history,
      bellOptOuts,
    };
  }

  // Checks and cleans an export file. Throws an Error with a user-readable
  // message if it isn't one. Invalid entries are skipped, not fatal.
  function parseExport(data) {
    if (!data || typeof data !== 'object' || data.app !== EXPORT_APP) {
      throw new Error('This file is not a YouTube Auto-Like export.');
    }
    if (!Number.isInteger(data.format) || data.format > EXPORT_FORMAT) {
      throw new Error('This export was made by a newer version of the extension. Update it first.');
    }
    const channels = (Array.isArray(data.channels) ? data.channels : [])
      .filter((c) => c && typeof c.id === 'string' && CHANNEL_ID_RE.test(c.id))
      .map((c) => ({
        id: c.id,
        name: text(c.name) || c.id,
        addedAt: time(c.addedAt),
        ...(c.source === 'bell' ? { source: 'bell' } : {}),
        ...(typeof c.cid === 'string' && CID_RE.test(c.cid) ? { cid: c.cid } : {}),
      }));
    const bellOptOuts = [...new Set((Array.isArray(data.bellOptOuts) ? data.bellOptOuts : [])
      .filter((id) => typeof id === 'string' && CHANNEL_ID_RE.test(id)))];
    const history = (Array.isArray(data.history) ? data.history : [])
      .filter((v) => v && typeof v.id === 'string' && VIDEO_ID_RE.test(v.id))
      .map((v) => ({
        id: v.id,
        title: text(v.title),
        channelId: text(v.channelId, 120),
        channelName: text(v.channelName),
        reason: text(v.reason, 60),
        likedAt: time(v.likedAt),
      }));
    const settings = {};
    if (data.settings && typeof data.settings === 'object') {
      Object.keys(DEFAULT_SETTINGS).forEach((key) => {
        if (typeof data.settings[key] === typeof DEFAULT_SETTINGS[key]) settings[key] = data.settings[key];
      });
      delete settings.pausedUntil; // about the moment, not something to restore
    }
    return {
      installId: text(data.installId, 60),
      exportedAt: text(data.exportedAt, 40),
      settings,
      tutorialSeen: data.tutorialSeen === true,
      channels,
      history,
      bellOptOuts,
    };
  }

  // Imports a parsed export. merge: adds what's missing and keeps existing
  // entries. replace: clears channels and history first. Returns counts.
  // Shows the first-run tutorial again (tutorial.js shows it on open video
  // tabs as soon as the flag is cleared).
  function resetTutorial() {
    return call('local', 'remove', TUTORIAL_KEY);
  }

  async function importData(parsed, { replace = false } = {}) {
    if (replace) {
      const existing = await listChannels();
      const optOuts = await listBellOptOuts();
      const keys = [...existing.map((c) => keyFor(c.id)), ...optOuts.map(bellOffKey)];
      if (keys.length) await remove(keys);
      await clearLikedVideos();
    }
    const [currentChannels, currentHistory] = await Promise.all([
      replace ? {} : get(null),
      replace ? {} : call('local', 'get', null),
    ]);

    const channelItems = {};
    parsed.channels
      .filter((c) => !currentChannels[keyFor(c.id)])
      .forEach(({ id, ...entry }) => { channelItems[keyFor(id)] = entry; });
    // An opt-out only applies to channels that end up turned off.
    (parsed.bellOptOuts || [])
      .filter((id) => !currentChannels[keyFor(id)] && !channelItems[keyFor(id)] && !currentChannels[bellOffKey(id)])
      .forEach((id) => { channelItems[bellOffKey(id)] = { at: Date.now() }; });
    const historyItems = {};
    parsed.history
      .filter((v) => !currentHistory[videoKey(v.id)])
      .forEach(({ id, ...entry }) => { historyItems[videoKey(id)] = entry; });

    try {
      if (Object.keys(channelItems).length) await set(channelItems);
    } catch (e) {
      throw new Error(`Couldn't save the channels (${e.message || e}). Chrome sync storage allows up to 512 items.`);
    }
    if (Object.keys(historyItems).length) await call('local', 'set', historyItems);
    if (Object.keys(parsed.settings).length) await updateSettings(parsed.settings);
    if (parsed.tutorialSeen) await call('local', 'set', { [TUTORIAL_KEY]: true });

    const channelsAdded = Object.keys(channelItems).filter((key) => key.startsWith(CHANNEL_PREFIX)).length;
    return {
      channelsAdded,
      channelsSkipped: parsed.channels.length - channelsAdded,
      historyAdded: Object.keys(historyItems).length,
      historySkipped: parsed.history.length - Object.keys(historyItems).length,
    };
  }

  return {
    isChannelEnabled,
    getChannel,
    enableChannel,
    disableChannel,
    updateChannels,
    isBellOptedOut,
    listChannels,
    getSettings,
    updateSettings,
    onSettingsChanged,
    onChannelsChanged,
    getLikedVideo,
    addLikedVideo,
    removeLikedVideo,
    listLikedVideos,
    clearLikedVideos,
    onHistoryChanged,
    getInstallId,
    exportData,
    parseExport,
    importData,
    resetTutorial,
  };
})();
