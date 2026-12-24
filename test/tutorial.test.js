'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { createPage, waitUntil, sleep } = require('./helpers/dom');

const WATCH_HTML = `
  <ytd-watch-metadata>
    <div id="menu"><like-button-view-model><button>Like</button></like-button-view-model></div>
    <segmented-like-dislike-button-view-model></segmented-like-dislike-button-view-model>
  </ytd-watch-metadata>`;

let page;
function open({ local = {}, toggle = true, dark = false } = {}) {
  const chrome = createFakeChrome({ local });
  page = createPage({ html: WATCH_HTML, chrome });
  if (toggle) page.document.querySelector('ytd-watch-metadata').append(page.document.createElement('yt-auto-like-toggle'));
  if (dark) page.document.documentElement.setAttribute('dark', '');
  page.load('i18n.js', 'tutorial.js');
  return { chrome, tutorial: page.evaluate('ytAutoLikeTutorial'), document: page.document };
}
afterEach(() => page.close());

const host = (document) => document.getElementById('yt-auto-like-tutorial');
const card = (document) => host(document).shadowRoot.querySelector('.card');
const title = (document) => card(document).querySelector('.title').textContent;
const badge = (document) => document.querySelector('yt-auto-like-toggle > yt-auto-like-tutorial-badge');
const clickBadge = (document) => badge(document).shadowRoot.querySelector('button').click();
const click = (document, selector) => card(document).querySelector(selector).click();

describe('tutorial', () => {
  it('shows only a badge on the heart until it is clicked', async () => {
    const { tutorial, document } = open();
    await tutorial.maybeShow();
    assert.ok(badge(document));
    assert.equal(badge(document).shadowRoot.querySelector('button').getAttribute('aria-label'), 'How YouTube Auto-Like works');
    assert.equal(host(document), null);
  });

  it('opens when the badge is clicked, and the badge stays while it is open', async () => {
    const { tutorial, document } = open();
    await tutorial.maybeShow();
    clickBadge(document);
    assert.ok(badge(document));
    assert.ok(badge(document).parentNode.hasAttribute('data-tutorial-badge'));
    assert.ok(host(document));
    assert.equal(title(document), 'YouTube Auto-Like is installed');
    assert.equal(card(document).getAttribute('role'), 'dialog');
    assert.match(card(document).textContent, /Nothing happens in the background/);
  });

  it('is not shown again once seen', async () => {
    const { tutorial, document } = open({ local: { tutorialSeen: true } });
    await tutorial.maybeShow();
    assert.equal(badge(document), null);
    assert.equal(host(document), null);
  });

  it('waits for the heart toggle to be on the page', async () => {
    const { tutorial, document } = open({ toggle: false });
    await tutorial.maybeShow();
    assert.equal(document.querySelector('yt-auto-like-tutorial-badge'), null);
  });

  it('is shown only once even if asked twice', async () => {
    const { tutorial, document } = open();
    await Promise.all([tutorial.maybeShow(), tutorial.maybeShow()]);
    await tutorial.maybeShow();
    assert.equal(document.querySelectorAll('yt-auto-like-tutorial-badge').length, 1);
    clickBadge(document);
    clickBadge(document);
    assert.equal(document.querySelectorAll('#yt-auto-like-tutorial').length, 1);
  });

  it('moves the badge to the new heart on the next video', async () => {
    const { tutorial, document } = open();
    await tutorial.maybeShow();
    document.querySelector('yt-auto-like-toggle').replaceWith(document.createElement('yt-auto-like-toggle'));
    assert.equal(badge(document), null);
    await tutorial.maybeShow();
    assert.ok(badge(document));
  });

  it('clicking the badge does not toggle the heart', async () => {
    const { tutorial, document } = open({ toggle: false });
    page.load('toggle.js');
    page.window.toggled = 0;
    page.evaluate(`{
      const toggle = ytAutoLikeToggle.create({ onToggle: () => { window.toggled += 1; } });
      toggle.update({ enabled: false, channelName: 'A' });
      document.querySelector('ytd-watch-metadata').append(toggle.element);
    }`);
    await tutorial.maybeShow();
    assert.ok(badge(document).assignedSlot, 'the heart button has a slot for it');
    clickBadge(document);
    assert.ok(host(document));
    assert.equal(page.window.toggled, 0);
  });

  it('the badge goes away when the tutorial is closed in another tab', async () => {
    const { tutorial, document, chrome } = open();
    await tutorial.maybeShow();
    chrome.storage.local.set({ tutorialSeen: true });
    await waitUntil(() => !badge(document), { message: 'badge removed' });
  });

  it('steps forward and back, and "Got it" on the last step finishes it', async () => {
    const { tutorial, document, chrome } = open();
    await tutorial.maybeShow();
    clickBadge(document);

    assert.equal(card(document).querySelector('.back'), null, 'no Back on the first step');
    click(document, '.next');
    assert.equal(title(document), 'Tap the heart');
    click(document, '.back');
    assert.equal(title(document), 'YouTube Auto-Like is installed');

    click(document, '.next');
    click(document, '.next');
    assert.equal(title(document), 'Know what happened');
    click(document, '.next');
    assert.equal(title(document), 'Auto-like with the bell');
    click(document, '.next');
    assert.equal(title(document), 'Channels and history');
    assert.equal(card(document).querySelector('.next').textContent, 'Got it');
    assert.equal(card(document).querySelectorAll('.dot.on').length, 1);

    click(document, '.next');
    assert.equal(host(document), null);
    assert.equal(badge(document), null);
    assert.equal(document.querySelector('yt-auto-like-toggle').hasAttribute('data-tutorial-badge'), false);
    await waitUntil(() => chrome.storage.local.data.get('tutorialSeen') === true, { message: 'seen flag' });
  });

  it('closing it with × or Escape marks it as seen', async () => {
    for (const close of [
      (document) => click(document, '.close'),
      (document) => document.dispatchEvent(new document.defaultView.KeyboardEvent('keydown', { key: 'Escape' })),
    ]) {
      const { tutorial, document, chrome } = open();
      await tutorial.maybeShow();
      clickBadge(document);
      close(document);
      assert.equal(host(document), null);
      assert.equal(badge(document), null);
      await waitUntil(() => chrome.storage.local.data.get('tutorialSeen') === true, { message: 'seen flag' });
      page.close();
    }
    open(); // for afterEach
  });

  it('hide() (leaving the watch page) does not mark it as seen', async () => {
    const { tutorial, document, chrome } = open();
    await tutorial.maybeShow();
    clickBadge(document);
    tutorial.hide();
    assert.equal(host(document), null);
    assert.equal(badge(document), null);
    await sleep(20);
    assert.equal(chrome.storage.local.data.has('tutorialSeen'), false);
  });

  it('shows the badge again right away when "Show again" is clicked in the popup', async () => {
    const { tutorial, document, chrome } = open({ local: { tutorialSeen: true } });
    await tutorial.maybeShow();
    assert.equal(badge(document), null);

    chrome.storage.local.remove('tutorialSeen');
    await waitUntil(() => badge(document), { message: 'badge shown' });
    assert.equal(host(document), null);
    clickBadge(document);
    assert.equal(title(document), 'YouTube Auto-Like is installed');
  });

  it('does not react to the flag being set', async () => {
    const { document, chrome } = open();
    chrome.storage.local.set({ tutorialSeen: true });
    await sleep(30);
    assert.equal(badge(document), null);
  });

  it('follows YouTube\'s dark theme', async () => {
    const { tutorial, document } = open({ dark: true });
    await tutorial.maybeShow();
    clickBadge(document);
    assert.ok(card(document).classList.contains('dark'));
  });

  it('stays quiet if storage is unavailable (extension reloaded)', async () => {
    const { tutorial, document, chrome } = open();
    chrome.storage.local.get = () => { throw new Error('Extension context invalidated.'); };
    await tutorial.maybeShow();
    assert.equal(badge(document), null);
  });
});
