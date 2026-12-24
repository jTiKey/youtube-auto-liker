#!/usr/bin/env node
'use strict';

// Generates the store images: renders store/shots.html and store/promo.html in
// headless Chrome (or Edge) in every language and writes
// store/screenshots/<lang>/*.png (not in git). The landing page's copies of the
// English ones in docs/img/ are updated too.
//
// Usage: npm run screenshots                  all images in all languages
//        npm run screenshots -- ja uk         only these languages
//        npm run screenshots -- 2- promo      only those whose name contains "2-" or "promo"
//        npm run screenshots -- ja 4-history  both
// Set CHROME_PATH if the browser isn't found.

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { createServer } = require('../store/serve');

const ROOT = path.resolve(__dirname, '..');
const OUT = path.join(ROOT, 'store', 'screenshots');
const DOCS = path.join(ROOT, 'docs', 'img');
// Folder names in _locales/, like the languages of the store listing.
const LANGUAGES = fs.readdirSync(path.join(ROOT, '_locales')).sort();
const TIMEOUT = 30000; // ms, for one image
const PARALLEL = 4; // images rendered at the same time

const IMAGES = [
  { name: '1-auto-like-channels', page: 'shots.html?n=1', width: 1280, height: 800, docs: true },
  { name: '2-gold-means-liked', page: 'shots.html?n=2', width: 1280, height: 800, docs: true },
  { name: '3-channel-page', page: 'shots.html?n=3', width: 1280, height: 800, docs: true },
  { name: '4-history', page: 'shots.html?n=4', width: 1280, height: 800, docs: true },
  { name: '5-private-by-design', page: 'shots.html?n=5', width: 1280, height: 800, docs: true },
  { name: 'promo-small-440x280', page: 'promo.html?tile=small', width: 440, height: 280 },
  { name: 'promo-marquee-1400x560', page: 'promo.html?tile=marquee', width: 1400, height: 560 },
];

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function findBrowser() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const windows = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
    .filter(Boolean);
  const candidates = [
    ...windows.map((dir) => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe')),
    ...windows.map((dir) => path.join(dir, 'Microsoft', 'Edge', 'Application', 'msedge.exe')),
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
    '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge',
  ];
  const found = candidates.find((file) => fs.existsSync(file));
  if (!found) throw new Error('Chrome or Edge not found. Set CHROME_PATH to the browser to use.');
  return found;
}

// Starts a headless browser with an empty profile and talks to it over the
// DevTools protocol (a pipe with messages separated by \0).
function launch() {
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-auto-like-screenshots-'));
  const browser = spawn(findBrowser(), [
    '--headless=new', '--remote-debugging-pipe', '--no-first-run', '--no-default-browser-check',
    '--hide-scrollbars', '--force-color-profile=srgb', '--lang=en-US', `--user-data-dir=${profile}`, 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });

  const pending = new Map();
  let failure = null;
  const fail = (error) => {
    failure = failure || error;
    pending.forEach(({ reject }) => reject(failure));
    pending.clear();
  };
  const exited = new Promise((resolve) => {
    browser.once('exit', () => { fail(new Error('The browser closed unexpectedly.')); resolve(); });
    browser.once('error', (error) => { fail(error); resolve(); });
  });
  browser.stdio[3].on('error', fail);
  browser.stdio[4].on('error', fail);

  let chunks = [];
  browser.stdio[4].on('data', (data) => {
    let start = 0;
    for (let end = data.indexOf(0); end >= 0; end = data.indexOf(0, start)) {
      chunks.push(data.subarray(start, end));
      const message = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      chunks = [];
      start = end + 1;
      const call = pending.get(message.id);
      if (!call) continue; // an event
      pending.delete(message.id);
      if (message.error) call.reject(new Error(`${call.method}: ${message.error.message}`));
      else call.resolve(message.result);
    }
    chunks.push(data.subarray(start));
  });

  let lastId = 0;
  return {
    send(method, params = {}, sessionId) {
      if (failure) return Promise.reject(failure);
      return new Promise((resolve, reject) => {
        lastId += 1;
        pending.set(lastId, { method, resolve, reject });
        browser.stdio[3].write(`${JSON.stringify({ id: lastId, method, params, sessionId })}\0`);
      });
    },
    async close() {
      browser.kill();
      await exited;
      try {
        fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
      } catch (e) { /* still locked: it's in the temp folder */ }
    },
  };
}

async function capture(browser, origin, { name, lang, page, width, height }) {
  const { targetId } = await browser.send('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await browser.send('Target.attachToTarget', { targetId, flatten: true });
  const send = (method, params) => browser.send(method, params, sessionId);
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  // The popup follows the system theme; the images use the dark one.
  await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
  await send('Page.navigate', { url: `${origin}/store/${page};lang=${lang}` });

  // The pages set data-ready once everything is drawn.
  const started = Date.now();
  for (;;) {
    const { result } = await send('Runtime.evaluate', { expression: 'document.documentElement.dataset.ready === "1"' });
    if (result.value === true) break;
    if (Date.now() - started > TIMEOUT) throw new Error(`${lang}/${name}: ${page} did not finish loading`);
    await sleep(100);
  }
  await sleep(300); // last layout changes and transitions

  const { data } = await send('Page.captureScreenshot', { format: 'png' });
  await browser.send('Target.closeTarget', { targetId });
  return Buffer.from(data, 'base64');
}

// Language codes pick languages, anything else picks images by name.
function select(args) {
  const languages = args.filter((arg) => LANGUAGES.includes(arg));
  const filters = args.filter((arg) => !LANGUAGES.includes(arg));
  const images = filters.length ? IMAGES.filter(({ name }) => filters.some((f) => name.includes(f))) : IMAGES;
  if (!images.length) throw new Error(`No image matches. Available: ${IMAGES.map(({ name }) => name).join(', ')}. Languages: ${LANGUAGES.join(', ')}`);
  return (languages.length ? languages : LANGUAGES)
    .flatMap((lang) => images.map((image) => ({ ...image, lang, docs: !!image.docs && lang === 'en' })));
}

async function main(args) {
  const images = select(args);
  const server = createServer();
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = launch();
    const origin = `http://127.0.0.1:${server.address().port}`;
    // Capture everything before writing, so a failure leaves the old set intact.
    const results = [];
    const queue = [...images.entries()];
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      while (queue.length) {
        const [index, image] = queue.shift();
        results[index] = { ...image, png: await capture(browser, origin, image) };
      }
    }));
    results.forEach(({ name, lang, docs, width, height, png }) => {
      const files = [path.join(OUT, lang, `${name}.png`), ...(docs ? [path.join(DOCS, `${name}.png`)] : [])];
      fs.mkdirSync(path.join(OUT, lang), { recursive: true });
      files.forEach((file) => fs.writeFileSync(file, png));
      console.log(`  ${lang}/${name}.png  ${width}x${height}${docs ? '  (+ docs/img)' : ''}`);
    });
    console.log(`\n${results.length} images -> ${path.relative(ROOT, OUT)}`);
  } finally {
    if (browser) await browser.close();
    server.closeAllConnections();
    server.close();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}

module.exports = { IMAGES, LANGUAGES, select };
