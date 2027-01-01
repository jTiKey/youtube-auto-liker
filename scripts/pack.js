#!/usr/bin/env node
'use strict';

// Packs the extension for the Chrome Web Store: writes
// dist/youtube-auto-like-<version>.zip containing only the files the extension
// uses. The list comes from manifest.json (and the scripts popup.html loads),
// so tests, node_modules, docs and the like are never included.
//
// Usage: npm run pack

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

function readText(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

// Files referenced by the manifest, and by any HTML pages it points to.
function collectFiles(manifest) {
  const files = new Set(['manifest.json']);
  const add = (file) => { if (file) files.add(file.replace(/^\.?\//, '')); };

  Object.values(manifest.icons || {}).forEach(add);
  const action = manifest.action || {};
  Object.values(typeof action.default_icon === 'string' ? { icon: action.default_icon } : action.default_icon || {}).forEach(add);
  (manifest.content_scripts || []).forEach((cs) => [...(cs.js || []), ...(cs.css || [])].forEach(add));
  if (manifest.background) [manifest.background.service_worker, ...(manifest.background.scripts || [])].forEach(add);
  (manifest.web_accessible_resources || []).forEach((r) => (r.resources || []).forEach(add));

  // Every language in _locales/ ships, so Chrome can pick the browser's language.
  if (manifest.default_locale) {
    fs.readdirSync(path.join(ROOT, '_locales'), { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .forEach((entry) => add(`_locales/${entry.name}/messages.json`));
  }

  const pages = [action.default_popup, manifest.options_page, manifest.options_ui && manifest.options_ui.page].filter(Boolean);
  pages.forEach((page) => {
    add(page);
    const html = readText(page);
    const dir = path.posix.dirname(page);
    for (const [, ref] of html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^"]+)"/g)) {
      if (!/^[a-z]+:|^\/\//i.test(ref)) add(path.posix.join(dir, ref));
    }
  });

  const list = [...files].sort();
  const missing = list.filter((file) => !fs.existsSync(path.join(ROOT, file)));
  if (missing.length) throw new Error(`Files referenced by the extension are missing: ${missing.join(', ')}`);
  return list;
}

// ---- Minimal ZIP writer (deflate, no dependencies) ---------------------------

function crc32(buffer) {
  if (zlib.crc32) return zlib.crc32(buffer) >>> 0; // Node 22.2+
  let crc = -1;
  for (const byte of buffer) {
    crc ^= byte;
    for (let i = 0; i < 8; i++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ -1) >>> 0;
}

function dosDateTime(date) {
  return {
    time: (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1),
    date: ((date.getFullYear() - 1980) << 9) | ((date.getMonth() + 1) << 5) | date.getDate(),
  };
}

function zip(entries) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const { time, date } = dosDateTime(new Date());

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const compressed = zlib.deflateRawSync(data, { level: 9 });
    const crc = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);       // version needed
    local.writeUInt16LE(0x0800, 6);   // UTF-8 names
    local.writeUInt16LE(8, 8);        // deflate
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(compressed.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    locals.push(local, nameBuf, compressed);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);     // version made by
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(compressed.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, nameBuf);

    offset += local.length + nameBuf.length + compressed.length;
  }

  const centralSize = centrals.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

// ---- Main -------------------------------------------------------------------

function pack() {
  const manifest = JSON.parse(readText('manifest.json'));
  const files = collectFiles(manifest);
  const entries = files.map((name) => ({ name, data: fs.readFileSync(path.join(ROOT, name)) }));

  fs.mkdirSync(DIST, { recursive: true });
  const out = path.join(DIST, `youtube-auto-like-${manifest.version}.zip`);
  fs.writeFileSync(out, zip(entries));
  return { out, files };
}

if (require.main === module) {
  const { out, files } = pack();
  files.forEach((file) => console.log(`  ${file}`));
  console.log(`\n${files.length} files -> ${path.relative(ROOT, out)} (${fs.statSync(out).size} bytes)`);
}

module.exports = { collectFiles, pack };
