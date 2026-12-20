#!/usr/bin/env node
'use strict';

// Builds docs/privacy.html from PRIVACY.md, so the hosted privacy policy page
// (served from /docs, next to the landing page docs/index.html) always says the same as the repository.
// Handles the Markdown PRIVACY.md uses: headings, paragraphs, "- " lists,
// **bold**, `code`, [links](url), "---" rules and two-space line breaks.
//
// Usage: npm run privacy

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'PRIVACY.md');
const OUT = path.join(ROOT, 'docs', 'privacy.html');

const escapeHtml = (text) => text
  .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inline(text) {
  const codes = [];
  let html = escapeHtml(text)
    .replace(/`([^`]+)`/g, (_, code) => `\u0000${codes.push(code) - 1}\u0000`)
    .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const external = /^https?:/.test(url) ? ' rel="noopener"' : '';
      return `<a href="${url}"${external}>${label}</a>`;
    });
  html = html.replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[i]}</code>`);
  return html;
}

function markdownToHtml(markdown) {
  const out = [];
  let paragraph = [];
  let list = null;

  const flushParagraph = () => {
    if (!paragraph.length) return;
    // Two trailing spaces mark a line break.
    const html = paragraph.map((line, i) =>
      inline(line.replace(/ {2,}$/, '')) + (i < paragraph.length - 1 && / {2,}$/.test(line) ? '<br>' : '')
    ).join('\n');
    out.push(`<p>${html}</p>`);
    paragraph = [];
  };
  const flushList = () => {
    if (!list) return;
    out.push(`<ul>\n${list.map((item) => `  <li>${inline(item)}</li>`).join('\n')}\n</ul>`);
    list = null;
  };

  for (const raw of markdown.replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, (spaces) => (spaces.length >= 2 ? '  ' : ''));
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    const item = line.match(/^\s*[-*]\s+(.*)$/);
    if (heading) {
      flushParagraph(); flushList();
      const level = heading[1].length;
      out.push(`<h${level}>${inline(heading[2].trim())}</h${level}>`);
    } else if (/^\s*---+\s*$/.test(line)) {
      flushParagraph(); flushList();
      out.push('<hr>');
    } else if (item) {
      flushParagraph();
      (list = list || []).push(item[1].trim());
    } else if (!line.trim()) {
      flushParagraph(); flushList();
    } else if (list && /^\s+/.test(line)) {
      list[list.length - 1] += ` ${line.trim()}`; // continuation of a list item
    } else {
      flushList();
      paragraph.push(line);
    }
  }
  flushParagraph(); flushList();
  return out.join('\n');
}

const CSS = `
  :root { color-scheme: light dark; --fg: #0f0f0f; --muted: #606060; --bg: #fff; --line: #e5e5e5; --accent: #b37a00; --code: #f2f2f2; }
  @media (prefers-color-scheme: dark) {
    :root { --fg: #f1f1f1; --muted: #aaa; --bg: #181818; --line: #333; --accent: #ffd23f; --code: #272727; }
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--bg); color: var(--fg); font: 16px/1.6 Roboto, "Segoe UI", Arial, sans-serif; }
  main { max-width: 760px; margin: 0 auto; padding: 40px 20px 64px; }
  header { display: flex; align-items: center; gap: 12px; margin-bottom: 8px; }
  header img { width: 40px; height: 40px; }
  h1 { font-size: 30px; line-height: 1.2; margin: 0; }
  h2 { font-size: 21px; margin: 36px 0 8px; padding-top: 16px; border-top: 1px solid var(--line); }
  h3 { font-size: 17px; margin: 24px 0 6px; }
  p, ul { margin: 0 0 12px; }
  ul { padding-left: 22px; }
  li { margin: 3px 0; }
  a { color: var(--accent); }
  code { background: var(--code); padding: 1px 5px; border-radius: 4px; font-size: .9em; }
  hr { border: 0; border-top: 1px solid var(--line); margin: 32px 0 16px; }
  hr + p { color: var(--muted); font-size: 14px; }
`;

function buildPage(markdown) {
  let body = markdownToHtml(markdown);
  // Put the extension icon next to the main heading.
  body = body.replace(/^<h1>(.*?)<\/h1>/, '<header><img src="icon-128.png" alt=""><h1>$1</h1></header>');
  return `<!DOCTYPE html>
<!-- Generated from PRIVACY.md by scripts/build-privacy.js. Do not edit by hand: run "npm run privacy". -->
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Privacy Policy · YouTube Auto-Like</title>
<link rel="icon" href="icon-128.png">
<style>${CSS}</style>
</head>
<body>
<main>
${body}
</main>
</body>
</html>
`;
}

function build() {
  const html = buildPage(fs.readFileSync(SOURCE, 'utf8'));
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, html);
  fs.copyFileSync(path.join(ROOT, 'icons', 'icon-128.png'), path.join(path.dirname(OUT), 'icon-128.png'));
  return OUT;
}

if (require.main === module) {
  console.log(`Wrote ${path.relative(ROOT, build())}`);
}

module.exports = { markdownToHtml, buildPage, SOURCE, OUT };
