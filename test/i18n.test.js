'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { createPage, waitUntil, readFile, ROOT } = require('./helpers/dom');

const LANGUAGES = fs.readdirSync(path.join(ROOT, '_locales'));
const messagesOf = (lang) => JSON.parse(readFile(`_locales/${lang}/messages.json`));

const POPUP_BODY = readFile('popup.html')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');

let page;
afterEach(() => page && page.close());

// overrides: { lang: messages } served instead of the real _locales file;
// null makes that file fail to load.
function open({ language, html = '', overrides = {} } = {}) {
  const chrome = createFakeChrome({ sync: language === undefined ? {} : { settings: { language } } });
  const fetched = [];
  const fetch = async (url) => {
    const lang = url.match(/_locales\/(\w+)\/messages\.json$/)[1];
    fetched.push(lang);
    if (overrides[lang] === null) throw new Error('Failed to fetch');
    return { ok: true, json: async () => overrides[lang] || messagesOf(lang) };
  };
  page = createPage({ html, chrome, globals: { fetch } });
  page.load('i18n.js');
  return { chrome, fetched, document: page.document, i18n: page.evaluate('ytAutoLikeI18n') };
}

describe('i18n: chosen language', () => {
  for (const language of [undefined, '', 'xx']) {
    it(`follows the browser when the setting is ${JSON.stringify(language)}`, async () => {
      const { chrome, fetched, i18n } = open({ language });
      await i18n.load();
      assert.equal(chrome.i18n.getMessage('tab_settings'), 'Settings');
      assert.equal(i18n.locale(), undefined);
      assert.deepEqual(fetched, []);
    });
  }

  for (const language of LANGUAGES) {
    it(`shows ${language} when it is chosen`, async () => {
      const { chrome, i18n } = open({ language });
      await i18n.load();
      assert.equal(chrome.i18n.getMessage('tab_settings'), messagesOf(language).tab_settings.message);
      assert.equal(i18n.locale(), language.replace('_', '-'));
    });
  }

  it('uses English for a message the language is missing', async () => {
    const { chrome, i18n } = open({ language: 'es', overrides: { es: { copy: { message: 'Copiar' } } } });
    await i18n.load();
    assert.equal(chrome.i18n.getMessage('copy'), 'Copiar');
    assert.equal(chrome.i18n.getMessage('tab_settings'), 'Settings');
  });

  it('follows the browser if the language files fail to load', async () => {
    const { chrome, i18n } = open({ language: 'es', overrides: { es: null, en: null } });
    await i18n.load();
    assert.equal(chrome.i18n.getMessage('tab_settings'), 'Settings');
    assert.equal(i18n.locale(), undefined);
  });

  it('fills in placeholders, keeping "$" sequences in the values', async () => {
    const { chrome, i18n } = open({ language: 'en' });
    await i18n.load();
    assert.equal(chrome.i18n.getMessage('toggle_off', 'A $& B $1'), 'Auto-like videos from A $& B $1');
    assert.equal(chrome.i18n.getMessage('import_done', ['1 channel', '2 videos']), 'Imported 1 channel and 2 videos.');
  });
});

describe('i18n: popup', () => {
  it('offers the browser language and every language in _locales', () => {
    const { document } = open({ html: POPUP_BODY });
    const values = [...document.querySelectorAll('#setting-language option')].map((option) => option.value);
    assert.deepEqual(values.sort(), ['', ...LANGUAGES].sort());
  });

  it('is drawn in the chosen language, with it selected', async () => {
    const { document } = open({ language: 'uk', html: POPUP_BODY });
    page.load('storage.js', 'popup.js');
    const select = document.getElementById('setting-language');
    await waitUntil(() => select.value === 'uk', { message: 'selected language' });
    assert.equal(document.getElementById('tab-settings').textContent, messagesOf('uk').tab_settings.message);
  });

  it('saves the language that is picked and keeps the other settings', async () => {
    const { chrome, document } = open({ html: POPUP_BODY });
    chrome.storage.sync.data.set('settings', { bellAutoLike: false });
    page.load('storage.js', 'popup.js');
    const bell = document.getElementById('setting-bell');
    bell.checked = true;
    await waitUntil(() => !bell.checked, { message: 'settings shown' });

    const select = document.getElementById('setting-language');
    select.value = 'ja';
    select.dispatchEvent(new page.window.Event('change'));
    await waitUntil(() => chrome.storage.sync.dump().settings.language === 'ja', { message: 'saved language' });
    assert.deepEqual(chrome.storage.sync.dump().settings, { bellAutoLike: false, language: 'ja' });
  });
});

describe('_locales', () => {
  const english = messagesOf('en');

  it('has every message the manifest uses', () => {
    const keys = [...readFile('manifest.json').matchAll(/__MSG_(\w+)__/g)].map(([, key]) => key);
    assert.deepEqual(keys.sort(), ['action_title', 'ext_description', 'ext_name']);
    keys.forEach((key) => assert.ok(english[key], key));
  });

  for (const lang of LANGUAGES) {
    it(`${lang} has the same messages and placeholders as English`, () => {
      const messages = messagesOf(lang);
      assert.deepEqual(Object.keys(messages).sort(), Object.keys(english).sort());
      const used = (entry) => (entry.message.match(/\$\w+\$/g) || []).map((p) => p.toLowerCase()).sort();
      Object.keys(english).forEach((key) => {
        assert.deepEqual(used(messages[key]), used(english[key]), key);
        assert.deepEqual(messages[key].placeholders, english[key].placeholders, key);
      });
    });
  }
});
