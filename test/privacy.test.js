'use strict';

const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { markdownToHtml, buildPage, SOURCE, OUT, INDEX, INDEX_HTML } = require('../scripts/build-privacy');

it('docs/privacy.html is up to date with PRIVACY.md (run "npm run privacy")', () => {
  const expected = buildPage(fs.readFileSync(SOURCE, 'utf8'));
  assert.equal(fs.readFileSync(OUT, 'utf8'), expected);
});

it('docs/index.html exists (static hosts need it) and forwards to the policy', () => {
  assert.equal(fs.readFileSync(INDEX, 'utf8'), INDEX_HTML);
  assert.match(INDEX_HTML, /url=privacy\.html/);
});

it('converts the Markdown PRIVACY.md uses', () => {
  const html = markdownToHtml([
    '# Title',
    '',
    'Some **bold** and `code` and a [link](https://example.com).',
    'Same paragraph.',
    '',
    '- one',
    '- two with `x`',
    '',
    '**Name:** Someone  ',
    '**Repo:** here',
    '',
    '---',
  ].join('\r\n'));
  assert.equal(html, [
    '<h1>Title</h1>',
    '<p>Some <strong>bold</strong> and <code>code</code> and a <a href="https://example.com" rel="noopener">link</a>.\nSame paragraph.</p>',
    '<ul>\n  <li>one</li>\n  <li>two with <code>x</code></li>\n</ul>',
    '<p><strong>Name:</strong> Someone<br>\n<strong>Repo:</strong> here</p>',
    '<hr>',
  ].join('\n'));
});

it('escapes HTML in the text', () => {
  assert.equal(markdownToHtml('a <b> & `<i>`'), '<p>a &lt;b&gt; &amp; <code>&lt;i&gt;</code></p>');
});
