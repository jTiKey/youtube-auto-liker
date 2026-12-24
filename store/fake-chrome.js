// Browser stand-in for chrome.storage / chrome.runtime with sample data, so
// the real popup can be rendered outside the extension for store screenshots.
// All channels and videos are made up.
(() => {
  'use strict';

  const now = Date.now();
  const min = 60 * 1000;
  const hour = 60 * min;
  const day = 24 * hour;

  const channels = [
    ['/@pixelgarden', 'Pixel Garden', 2 * day],
    ['/@nightowlkitchen', 'Night Owl Kitchen', 9 * day],
    ['/@tinyengines', 'Tiny Engines', 16 * day],
    ['/@fieldnotes', 'Field Notes', 30 * day],
    ['/@brassandtape', 'Brass & Tape', 45 * day],
    ['/@slowtravelclub', 'Slow Travel Club', 70 * day],
  ];

  // Titles come from store/locales/, in this order.
  const videos = [
    ['Pixel Garden', 4 * min],
    ['Night Owl Kitchen', 52 * min],
    ['Tiny Engines', 3 * hour],
    ['Field Notes', 7 * hour],
    ['Brass & Tape', 20 * hour],
    ['Slow Travel Club', 1.3 * day],
    ['Pixel Garden', 2.2 * day],
    ['Night Owl Kitchen', 3 * day],
    ['Tiny Engines', 4 * day],
    ['Field Notes', 6 * day],
    ['Brass & Tape', 8 * day],
    ['Slow Travel Club', 11 * day],
    ['Pixel Garden', 13 * day],
  ];

  const seed = {
    sync: {
      settings: { bellAutoLike: true, language: storeStrings.lang },
      ...Object.fromEntries(channels.map(([id, name, ago]) => [`channel:${id}`, { name, addedAt: now - ago }])),
    },
    local: {
      tutorialSeen: true,
      installId: '7f3c9a2e-41b8-4d6a-9c0e-5b2f8e1d4a67',
      ...Object.fromEntries(videos.map(([channelName, ago], i) => [
        `video:demo${String(i).padStart(7, '0')}`,
        {
          title: storeStrings.strings.videos[i],
          channelName,
          channelId: channels.find(([, name]) => name === channelName)[0],
          reason: 'channel is on',
          likedAt: now - ago,
        },
      ])),
    },
  };

  function area(data) {
    const copy = (value) => JSON.parse(JSON.stringify(value));
    return {
      get(keys, cb) {
        const out = {};
        (keys == null ? Object.keys(data) : [].concat(keys))
          .forEach((key) => { if (key in data) out[key] = copy(data[key]); });
        setTimeout(() => cb(out), 0);
      },
      set(items, cb) { Object.assign(data, copy(items)); setTimeout(() => cb && cb(), 0); },
      remove(keys, cb) { [].concat(keys).forEach((key) => delete data[key]); setTimeout(() => cb && cb(), 0); },
    };
  }

  // The extension's own strings, in the language of the image.
  const MESSAGES = storeStrings.readJson(`/_locales/${storeStrings.lang}/messages.json`);

  function getMessage(key, substitutions) {
    const entry = MESSAGES[key];
    if (!entry) return '';
    const values = substitutions == null ? [] : [].concat(substitutions);
    let text = entry.message;
    Object.entries(entry.placeholders || {}).forEach(([name, { content }]) => {
      const index = Number(content.slice(1)) - 1;
      text = text.replace(new RegExp(`\\$${name}\\$`, 'gi'), values[index] ?? '');
    });
    return text;
  }

  window.chrome = {
    runtime: {
      lastError: undefined,
      getManifest: () => ({ version: '2.0' }),
      getURL: (path) => path,
    },
    storage: {
      sync: area(seed.sync),
      local: area(seed.local),
      onChanged: { addListener() {} },
    },
    i18n: { getMessage },
    tabs: { create() {} },
  };
})();
