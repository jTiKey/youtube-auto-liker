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
    // Also auto-like when the channel's notification bell is set to "All".
    // Kept for a future option; no UI for it yet.
    bellAutoLike: false,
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

  return {
    isChannelEnabled,
    enableChannel,
    disableChannel,
    listChannels,
    getSettings,
    updateSettings,
    onChannelsChanged,
    getLikedVideo,
    addLikedVideo,
    removeLikedVideo,
    listLikedVideos,
    clearLikedVideos,
    onHistoryChanged,
  };
})();
