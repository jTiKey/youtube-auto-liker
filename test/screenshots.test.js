'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { IMAGES, LANGUAGES, select } = require('../scripts/screenshots');
const { readFile, ROOT } = require('./helpers/dom');

it('npm run screenshots covers every store page and image', () => {
  const pages = [
    ...[...readFile('store/shots.html').matchAll(/data-n="(\d+)"/g)].map(([, n]) => `shots.html?n=${n}`),
    ...[...readFile('store/promo.html').matchAll(/data-tile="(\w+)"/g)].map(([, tile]) => `promo.html?tile=${tile}`),
  ];
  assert.deepEqual(IMAGES.map(({ page }) => page).sort(), pages.sort());
});

it('docs/img has the English images in the right size', () => {
  IMAGES.filter(({ docs }) => docs).forEach(({ name, width, height }) => {
    const png = fs.readFileSync(path.join(ROOT, 'docs', 'img', `${name}.png`));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], name);
  });
});

it('picks images by language and part of their name', () => {
  const names = (args) => select(args).map(({ lang, name }) => `${lang}/${name}`);
  assert.equal(select([]).length, IMAGES.length * LANGUAGES.length);
  assert.deepEqual(names(['ja', 'uk', '4-']), ['ja/4-history', 'uk/4-history']);
  assert.deepEqual(names(['promo-small']), LANGUAGES.map((lang) => `${lang}/promo-small-440x280`));
  assert.ok(select(['ja']).every(({ docs }) => !docs), 'only English goes to docs/img');
  assert.throws(() => select(['nope']), /No image matches/);
});

describe('store texts', () => {
  const textsOf = (lang) => JSON.parse(readFile(`store/locales/${lang}.json`));
  const english = textsOf('en');
  for (const lang of LANGUAGES) {
    it(`${lang} has every image text and a description`, () => {
      const texts = textsOf(lang);
      assert.deepEqual(Object.keys(texts).sort(), Object.keys(english).sort());
      Object.keys(english).filter((key) => Array.isArray(english[key]))
        .forEach((key) => assert.equal(texts[key].length, english[key].length, key));
      const description = readFile(`store/descriptions/${lang}.txt`).trim();
      assert.ok(description.length > 0 && description.length <= 16000);
      const messages = JSON.parse(readFile(`_locales/${lang}/messages.json`));
      const title = messages.ext_name.message;
      assert.ok(title.startsWith('YouTube Auto-Like') && title.length <= 75, `title is ${title.length} characters`);
      const summary = messages.ext_description.message;
      assert.ok(summary.length <= 132, `summary is ${summary.length} characters`);
    });
  }
});
