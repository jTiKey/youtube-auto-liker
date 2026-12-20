'use strict';

const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const { JSDOM, VirtualConsole } = require('jsdom');

const ROOT = path.resolve(__dirname, '..', '..');

// Creates a jsdom window at `url` with `html` in the body and the fake
// `chrome` installed. load(...files) runs extension files the way Chrome runs
// content scripts: as classic scripts in one realm, so top-level `const`s in
// one file are visible to the next.
function createPage({ url = 'https://www.youtube.com/', html = '', chrome, globals = {} } = {}) {
  const virtualConsole = new VirtualConsole(); // keep test output quiet
  const dom = new JSDOM(`<!DOCTYPE html><html><head></head><body>${html}</body></html>`, {
    url,
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    virtualConsole,
  });
  const { window } = dom;
  polyfill(window);
  window.chrome = chrome;
  Object.assign(window, globals);
  const context = dom.getInternalVMContext();

  return {
    window,
    document: window.document,
    load(...files) {
      files.forEach((file) => {
        const filename = path.join(ROOT, file);
        new vm.Script(fs.readFileSync(filename, 'utf8'), { filename }).runInContext(context);
      });
    },
    // Evaluates an expression in the page, e.g. a script's top-level const.
    evaluate(code) {
      return new vm.Script(code).runInContext(context);
    },
    // SPA navigation the way YouTube does it.
    navigate(to) {
      window.history.pushState({}, '', to);
      window.document.dispatchEvent(new window.Event('yt-navigate-finish'));
    },
    close() {
      window.close(); // also clears the page's timers
    },
  };
}

// Fills in browser APIs jsdom doesn't implement and the extension relies on.
function polyfill(window) {
  const proto = window.HTMLElement.prototype;
  if (!('innerText' in proto)) {
    Object.defineProperty(proto, 'innerText', {
      configurable: true,
      get() { return this.textContent; },
      set(value) { this.textContent = value; },
    });
  }
  // Visible unless it, or an ancestor, is [hidden] or visibility:hidden.
  proto.checkVisibility = function checkVisibility() {
    for (let el = this; el && el.nodeType === 1; el = el.parentElement || el.getRootNode().host) {
      if (el.hidden || el.style.visibility === 'hidden') return false;
    }
    return this.isConnected;
  };
  window.Element.prototype.scrollIntoView = function scrollIntoView() {};
  if (!window.crypto || typeof window.crypto.randomUUID !== 'function') {
    Object.defineProperty(window, 'crypto', { value: webcrypto, configurable: true });
  }
}

// Resolves once check() is truthy (polling), or rejects after `timeout` ms.
async function waitUntil(check, { timeout = 2000, message = 'condition' } = {}) {
  const started = Date.now();
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() - started > timeout) throw new Error(`Timed out waiting for ${message}`);
    await sleep(10);
  }
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function readFile(file) {
  return fs.readFileSync(path.join(ROOT, file), 'utf8');
}

module.exports = { createPage, waitUntil, sleep, readFile, ROOT };
