'use strict';

// In-memory stand-in for the parts of the `chrome` API the extension uses:
// chrome.storage.{sync,local} (callback style, with chrome.runtime.lastError),
// chrome.storage.onChanged, chrome.runtime.getManifest/getURL and
// chrome.tabs.create.
//
// Callbacks run asynchronously, as in Chrome. Values are deep-copied in and
// out, so tests can't accidentally share objects with the code under test.

const fs = require('fs');
const path = require('path');

const SYNC_MAX_ITEMS = 512; // chrome.storage.sync.MAX_ITEMS

// The English messages, as chrome.i18n.getMessage reads them from _locales/en.
const EN_MESSAGES = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', '_locales', 'en', 'messages.json'), 'utf8')
);

function getMessage(key, substitutions) {
  const entry = EN_MESSAGES[key];
  if (!entry) return '';
  const values = substitutions == null ? [] : [].concat(substitutions);
  let text = entry.message;
  Object.entries(entry.placeholders || {}).forEach(([name, { content }]) => {
    const index = Number(content.slice(1)) - 1;
    text = text.replace(new RegExp(`\\$${name}\\$`, 'gi'), values[index] ?? '');
  });
  return text;
}

function createFakeChrome({ sync = {}, local = {}, version = '2.0' } = {}) {
  const listeners = new Set();
  const chrome = {
    runtime: {
      lastError: undefined,
      id: 'test-extension-id',
      getManifest: () => ({ version }),
      getURL: (path) => `chrome-extension://test-extension-id/${path}`,
    },
    storage: {
      onChanged: {
        addListener: (fn) => listeners.add(fn),
        removeListener: (fn) => listeners.delete(fn),
      },
    },
    i18n: {
      getMessage,
    },
    tabs: {
      created: [],
      create(props) { chrome.tabs.created.push(props); },
    },
  };

  // Calls cb(result) later with chrome.runtime.lastError set to `error`.
  function reply(cb, result, error) {
    setTimeout(() => {
      chrome.runtime.lastError = error;
      try {
        if (cb) cb(result);
      } finally {
        chrome.runtime.lastError = undefined;
      }
    }, 0);
  }

  function emit(areaName, changes) {
    if (!Object.keys(changes).length) return;
    setTimeout(() => listeners.forEach((fn) => fn(structuredClone(changes), areaName)), 0);
  }

  function createArea(areaName, initial, { maxItems = Infinity } = {}) {
    const data = new Map(Object.entries(structuredClone(initial)));
    const area = {
      // Test controls (not part of the Chrome API).
      data,
      calls: [],
      failNext: null, // set to a message to make the next call fail

      get(keys, cb) {
        area.calls.push(['get', keys]);
        if (takeFailure(cb)) return;
        const out = {};
        const wanted = keys == null ? [...data.keys()] : [].concat(keys);
        wanted.forEach((key) => { if (data.has(key)) out[key] = structuredClone(data.get(key)); });
        reply(cb, out);
      },

      set(items, cb) {
        area.calls.push(['set', items]);
        if (takeFailure(cb)) return;
        const keys = Object.keys(items);
        const newKeys = keys.filter((key) => !data.has(key));
        if (data.size + newKeys.length > maxItems) {
          reply(cb, undefined, { message: 'Resource::kQuotaBytes quota exceeded: MAX_ITEMS' });
          return;
        }
        const changes = {};
        keys.forEach((key) => {
          const newValue = structuredClone(items[key]);
          changes[key] = data.has(key) ? { oldValue: data.get(key), newValue } : { newValue };
          data.set(key, newValue);
        });
        emit(areaName, changes);
        reply(cb);
      },

      remove(keys, cb) {
        area.calls.push(['remove', keys]);
        if (takeFailure(cb)) return;
        const changes = {};
        [].concat(keys).forEach((key) => {
          if (!data.has(key)) return;
          changes[key] = { oldValue: data.get(key) };
          data.delete(key);
        });
        emit(areaName, changes);
        reply(cb);
      },

      // Plain-object snapshot of everything stored.
      dump() {
        return Object.fromEntries([...data].map(([key, value]) => [key, structuredClone(value)]));
      },
    };

    function takeFailure(cb) {
      if (!area.failNext) return false;
      const message = area.failNext;
      area.failNext = null;
      reply(cb, undefined, { message });
      return true;
    }

    return area;
  }

  chrome.storage.sync = createArea('sync', sync, { maxItems: SYNC_MAX_ITEMS });
  chrome.storage.local = createArea('local', local);
  chrome.storage.session = createArea('session', {});
  return chrome;
}

module.exports = { createFakeChrome, SYNC_MAX_ITEMS };
