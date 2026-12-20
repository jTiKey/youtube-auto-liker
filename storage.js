// Shared storage helpers (content scripts and popup).
//
// chrome.storage.sync, so the list follows the user's Chrome profile:
//   "channel:<channel path>" -> { name, addedAt }   one key per channel
//   "settings"               -> { bellAutoLike }
// One key per channel keeps each item small (sync allows 8 KB per item,
// 512 items in total).
const ytAutoLikeStorage = (() => {
  'use strict';

  const CHANNEL_PREFIX = 'channel:';
  const SETTINGS_KEY = 'settings';
  const DEFAULT_SETTINGS = {
    // Also auto-like when the channel's notification bell is set to "All".
    // Kept for a future option; no UI for it yet.
    bellAutoLike: false,
  };

  const area = () => chrome.storage.sync;

  function get(keys) {
    return new Promise((resolve, reject) => {
      area().get(keys, (items) => {
        if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
        else resolve(items || {});
      });
    });
  }

  function set(items) {
    return new Promise((resolve, reject) => {
      area().set(items, () => {
        if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
        else resolve();
      });
    });
  }

  function remove(keys) {
    return new Promise((resolve, reject) => {
      area().remove(keys, () => {
        if (chrome.runtime.lastError) reject(chrome.runtime.lastError);
        else resolve();
      });
    });
  }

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
  };
})();
