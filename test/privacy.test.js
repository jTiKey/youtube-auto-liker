'use strict';

const { it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { markdownToHtml, buildPage, SOURCE, OUT } = require('../scripts/build-privacy');

const DOCS = path.dirname(OUT);

it('docs/privacy.html is up to date with PRIVACY.md (run "npm run privacy")', () => {
  const expected = buildPage(fs.readFileSync(SOURCE, 'utf8'));
  assert.equal(fs.readFileSync(OUT, 'utf8'), expected);
});

it('the landing page (docs/index.html) links to the policy and only uses files that exist', () => {
  const html = fs.readFileSync(path.join(DOCS, 'index.html'), 'utf8');
  assert.match(html, /href="privacy\.html"/);
  const refs = [...html.matchAll(/\b(?:src|href)="([^"#]+)"/g)].map((m) => m[1])
    .filter((ref) => !/^[a-z]+:|^\/\/|^\.\/$|^[A-Z_]+$/.test(ref));
  assert.ok(refs.length > 0);
  for (const ref of refs) assert.ok(fs.existsSync(path.join(DOCS, ref)), `missing docs/${ref}`);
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
