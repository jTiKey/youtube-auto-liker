// Shared storage helpers (content scripts and popup).
//
// chrome.storage.sync, so the list follows the user's Chrome profile:
//   "channel:<channel path>" -> { name, addedAt }   one key per channel
//   "settings"               -> { bellAutoLike }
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

  async function isChannelEnabled(channelId) {
    const key = keyFor(channelId);
    return !!(await get(key))[key];
  }

  function enableChannel(channelId, name) {
    return set({ [keyFor(channelId)]: { name, addedAt: Date.now() } });
  }

  function disableChannel(channelId) {
    return remove(keyFor(channelId));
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
  const VIDEO_ID_RE = /^[\w-]{6,20}$/;

  const text = (value, max = 300) => (typeof value === 'string' ? value.slice(0, max) : '');
  const time = (value) => (Number.isFinite(value) && value > 0 ? value : Date.now());

  async function exportData() {
    const [installId, settings, channels, history, local] = await Promise.all([
      getInstallId(),
      getSettings(),
      listChannels(),
      listLikedVideos(),
      call('local', 'get', TUTORIAL_KEY),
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
      .map((c) => ({ id: c.id, name: text(c.name) || c.id, addedAt: time(c.addedAt) }));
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
    }
    return {
      installId: text(data.installId, 60),
      exportedAt: text(data.exportedAt, 40),
      settings,
      tutorialSeen: data.tutorialSeen === true,
      channels,
      history,
    };
  }

  // Imports a parsed export. merge: adds what's missing and keeps existing
  // entries. replace: clears channels and history first. Returns counts.
  async function importData(parsed, { replace = false } = {}) {
    if (replace) {
      const existing = await listChannels();
      if (existing.length) await remove(existing.map((c) => keyFor(c.id)));
      await clearLikedVideos();
    }
    const [currentChannels, currentHistory] = await Promise.all([
      replace ? {} : get(null),
      replace ? {} : call('local', 'get', null),
    ]);

    const channelItems = {};
    parsed.channels
      .filter((c) => !currentChannels[keyFor(c.id)])
      .forEach((c) => { channelItems[keyFor(c.id)] = { name: c.name, addedAt: c.addedAt }; });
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

    return {
      channelsAdded: Object.keys(channelItems).length,
      channelsSkipped: parsed.channels.length - Object.keys(channelItems).length,
      historyAdded: Object.keys(historyItems).length,
      historySkipped: parsed.history.length - Object.keys(historyItems).length,
    };
  }

  return {
    isChannelEnabled,
    enableChannel,
    disableChannel,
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
  };
})();
