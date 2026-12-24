'use strict';

const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { IMAGES, select } = require('../scripts/screenshots');
const { readFile, ROOT } = require('./helpers/dom');

it('npm run screenshots covers every store page and image', () => {
  const pages = [
    ...[...readFile('store/shots.html').matchAll(/data-n="(\d+)"/g)].map(([, n]) => `shots.html?n=${n}`),
    ...[...readFile('store/promo.html').matchAll(/data-tile="(\w+)"/g)].map(([, tile]) => `promo.html?tile=${tile}`),
  ];
  assert.deepEqual(IMAGES.map(({ page }) => page).sort(), pages.sort());
  assert.deepEqual(
    IMAGES.map(({ name }) => `${name}.png`).sort(),
    fs.readdirSync(path.join(ROOT, 'store', 'screenshots')).sort()
  );
});

it('the store images have the right size, and docs/img has the same files', () => {
  IMAGES.forEach(({ name, width, height, docs }) => {
    const png = fs.readFileSync(path.join(ROOT, 'store', 'screenshots', `${name}.png`));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [width, height], name);
    if (docs) assert.ok(png.equals(fs.readFileSync(path.join(ROOT, 'docs', 'img', `${name}.png`))), `docs/img/${name}.png`);
  });
});

it('picks images by part of their name', () => {
  assert.deepEqual(select(['4-', 'promo-small']).map(({ name }) => name), ['4-history', 'promo-small-440x280']);
  assert.throws(() => select(['nope']), /No image matches/);
});
