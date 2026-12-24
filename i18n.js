// Interface language chosen in Settings. chrome.i18n follows the browser
// language, so when the user picks another language the strings come from that
// _locales file instead (English fills in any missing key).
// Loaded before any script that shows text. Exposes ytAutoLikeI18n.load(),
// which resolves once the saved language is ready. It also replaces
// chrome.i18n.getMessage, so the callers keep using it unchanged.
const ytAutoLikeI18n = (() => {
  'use strict';

  const SUPPORTED = ['en', 'es', 'pt_BR', 'hi', 'ja', 'ro', 'uk'];
  const SETTINGS_KEY = 'settings';
  const browserGetMessage = chrome.i18n.getMessage.bind(chrome.i18n);
  let messages = null; // { key: { message, placeholders? } } for the chosen language
  let ready = null;
  let locale; // BCP 47 tag of the chosen language; undefined follows the browser

  async function readLocale(lang) {
    try {
      const response = await fetch(chrome.runtime.getURL(`_locales/${lang}/messages.json`));
      return response.ok ? await response.json() : {};
    } catch (e) {
      return {};
    }
  }

  // Fills in named $NAME$ placeholders, like chrome.i18n. The replacement is a
  // function so a "$&" in a channel name is kept as is.
  function substitute(entry, substitutions) {
    const values = substitutions == null ? [] : [].concat(substitutions);
    let text = entry.message;
    Object.entries(entry.placeholders || {}).forEach(([name, { content }]) => {
      const index = Number(content.slice(1)) - 1;
      text = text.replace(new RegExp(`\\$${name}\\$`, 'gi'), () => values[index] ?? '');
    });
    return text;
  }

  function getMessage(key, substitutions) {
    const entry = messages && messages[key];
    if (!entry) return browserGetMessage(key, substitutions);
    return substitute(entry, substitutions);
  }

  function readLanguage() {
    return new Promise((resolve) => {
      try {
        chrome.storage.sync.get(SETTINGS_KEY, (items) => {
          resolve(((items || {})[SETTINGS_KEY] || {}).language || '');
        });
      } catch (e) {
        resolve('');
      }
    });
  }

  // '' means "follow the browser": no override.
  function load() {
    if (!ready) {
      ready = (async () => {
        const lang = await readLanguage();
        if (!SUPPORTED.includes(lang)) return;
        const [base, chosen] = await Promise.all([readLocale('en'), readLocale(lang)]);
        const merged = { ...base, ...chosen };
        if (!Object.keys(merged).length) return;
        messages = merged;
        locale = lang.replace('_', '-');
      })();
    }
    return ready;
  }

  chrome.i18n.getMessage = getMessage;

  return { load, locale: () => locale };
})();
