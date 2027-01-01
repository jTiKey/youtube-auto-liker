'use strict';

const { it } = require('node:test');
const assert = require('node:assert/strict');
const { collectFiles } = require('../scripts/pack');
const { readFile } = require('./helpers/dom');

it('packs exactly the files the extension uses, and nothing for development', () => {
  const files = collectFiles(JSON.parse(readFile('manifest.json')));
  assert.deepEqual(files, [
    '_locales/en/messages.json',
    '_locales/es/messages.json',
    '_locales/hi/messages.json',
    '_locales/ja/messages.json',
    '_locales/pt_BR/messages.json',
    '_locales/ro/messages.json',
    '_locales/uk/messages.json',
    'background.js',
    'bulk.js',
    'collaborators.js',
    'content.js',
    'drive.js',
    'i18n.js',
    'icons/icon-128.png',
    'icons/icon-16.png',
    'icons/icon-32.png',
    'icons/icon-48.png',
    'icons/kofi-button.png',
    'manifest.json',
    'popup.html',
    'popup.js',
    'storage.js',
    'sync.js',
    'toggle.js',
    'tutorial.js',
  ]);
});

it('fails loudly when the manifest points at a missing file', () => {
  assert.throws(() => collectFiles({ content_scripts: [{ js: ['nope.js'] }] }), /missing: nope\.js/);
});
