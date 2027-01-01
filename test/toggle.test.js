'use strict';

const { describe, it, beforeEach, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { createPage } = require('./helpers/dom');

const WATCH_HTML = `
  <ytd-watch-metadata>
    <div id="top-level-buttons-computed">
      <segmented-like-dislike-button-view-model id="pill"></segmented-like-dislike-button-view-model>
      <button id="share">Share</button>
    </div>
  </ytd-watch-metadata>`;

const CHANNEL_HTML = `
  <ytd-browse page-subtype="channels">
    <yt-page-header-view-model>
      <yt-flexible-actions-view-model>
        <div id="subscribe">Subscribe</div>
        <div id="join">Join</div>
      </yt-flexible-actions-view-model>
    </yt-page-header-view-model>
  </ytd-browse>`;

let page;
let Toggle;
let document;
function open(html) {
  page = createPage({ html, chrome: createFakeChrome() });
  page.load('toggle.js');
  Toggle = page.evaluate('ytAutoLikeToggle');
  ({ document } = page);
}
afterEach(() => page.close());

const shadowButton = (host) => host.shadowRoot.querySelector('button');

function assertDarkColors(host) {
  const { textContent } = document.getElementById('yt-auto-like-toggle-style');
  const [, selector] = textContent.match(/([^{}]*)\{[^}]*--fg: #f1f1f1/);
  const matches = () => host.matches(selector.replace(/\/\*[\s\S]*?\*\//g, '').trim());
  assert.equal(matches(), false, 'light theme');
  document.documentElement.setAttribute('dark', '');
  assert.equal(matches(), true, 'dark theme');
}

describe('heart segment (watch page)', () => {
  beforeEach(() => open(WATCH_HTML));

  it('gets light-on-dark colors in dark mode', () => {
    const toggle = Toggle.create({ onToggle() {} });
    toggle.mount();
    assertDarkColors(toggle.element);
  });

  it('mounts directly to the left of the like pill', () => {
    const toggle = Toggle.create({ onToggle() {} });
    assert.equal(toggle.mount(), true);
    assert.equal(document.getElementById('pill').previousElementSibling, toggle.element);
    assert.equal(toggle.element.tagName.toLowerCase(), 'yt-auto-like-toggle');
    assert.ok(document.querySelector('ytd-watch-metadata').hasAttribute('data-yt-auto-like-fused'));
  });

  it('mounting again does not duplicate it, and re-attaches after a re-render', () => {
    const toggle = Toggle.create({ onToggle() {} });
    toggle.mount();
    toggle.mount();
    assert.equal(document.querySelectorAll('yt-auto-like-toggle').length, 1);

    // YouTube re-renders the action row and drops our element.
    const row = document.getElementById('top-level-buttons-computed');
    row.innerHTML = '<segmented-like-dislike-button-view-model id="pill"></segmented-like-dislike-button-view-model>';
    assert.equal(toggle.mount(), true);
    assert.equal(document.getElementById('pill').previousElementSibling, toggle.element);
  });

  it('returns false while the pill is not rendered', () => {
    document.getElementById('pill').remove();
    assert.equal(Toggle.create({ onToggle() {} }).mount(), false);
    assert.equal(document.querySelector('yt-auto-like-toggle'), null);
  });

  it('is disabled until its state is known', () => {
    let calls = 0;
    const toggle = Toggle.create({ onToggle() { calls += 1; } });
    toggle.mount();
    shadowButton(toggle.element).click();
    assert.equal(calls, 0);
    assert.equal(shadowButton(toggle.element).disabled, true);
  });

  it('reflects the state in aria-pressed, the label and the gold ring', () => {
    const toggle = Toggle.create({ onToggle() {} });
    const button = shadowButton(toggle.element);
    const ring = toggle.element.shadowRoot.querySelector('.ring');

    toggle.update({ enabled: false, channelName: 'Chan' });
    assert.equal(button.getAttribute('aria-pressed'), 'false');
    assert.equal(button.getAttribute('aria-label'), 'Auto-like videos from Chan');
    assert.equal(button.title, '', 'no native tooltip next to ours');
    assert.equal(ring.classList.contains('on'), false);

    toggle.update({ enabled: true, channelName: 'Chan' });
    assert.equal(button.getAttribute('aria-pressed'), 'true');
    assert.equal(button.getAttribute('aria-label'), 'Auto-like is on for Chan. Click to turn off.');
    assert.equal(ring.classList.contains('on'), true);

    toggle.update({ enabled: false });
    assert.equal(button.getAttribute('aria-label'), 'Auto-like videos from this channel');
  });

  it('shows a tooltip on hover, but not on touch', () => {
    const toggle = Toggle.create({ onToggle() {} });
    toggle.mount();
    const button = shadowButton(toggle.element);
    const tooltip = toggle.element.shadowRoot.querySelector('.tooltip');
    const shown = () => tooltip.classList.contains('shown');
    const point = (type, pointerType = 'mouse') =>
      button.dispatchEvent(new page.window.PointerEvent(type, { pointerType }));

    point('pointerenter');
    assert.equal(shown(), false, 'state not known yet');

    toggle.update({ enabled: false, channelName: 'Chan' });
    point('pointerenter', 'touch');
    assert.equal(shown(), false, 'touch');
    point('pointerenter');
    assert.equal(shown(), true);
    assert.equal(tooltip.textContent, 'Auto-like videos from Chan');
    point('pointerleave');
    assert.equal(shown(), false);

    point('pointerenter');
    button.click();
    assert.equal(shown(), false, 'clicked');
  });

  it('places the tooltip below the button, or above it at the bottom of the window', () => {
    const toggle = Toggle.create({ onToggle() {} });
    toggle.mount();
    toggle.update({ enabled: false, channelName: 'Chan' });
    const button = shadowButton(toggle.element);
    const tooltip = toggle.element.shadowRoot.querySelector('.tooltip');
    Object.defineProperty(document.documentElement, 'clientHeight', { value: 600 });
    tooltip.getBoundingClientRect = () => ({ width: 100, height: 34 });
    const topFor = (top) => {
      button.getBoundingClientRect = () => ({ left: 200, width: 44, top, bottom: top + 40 });
      button.dispatchEvent(new page.window.PointerEvent('pointerenter', { pointerType: 'mouse' }));
      return tooltip.style.top;
    };

    assert.equal(topFor(300), '356px', 'below');
    assert.equal(topFor(540), '490px', 'above');
  });

  it('keeps its background on hover', () => {
    const { shadowRoot } = Toggle.create({ onToggle() {} }).element;
    assert.doesNotMatch(shadowRoot.querySelector('style').textContent, /button:hover/);
  });

  it('calls onToggle on click without the click reaching YouTube', () => {
    let calls = 0;
    const toggle = Toggle.create({ onToggle() { calls += 1; } });
    toggle.mount();
    toggle.update({ enabled: false, channelName: 'Chan' });
    let reachedYouTube = false;
    document.querySelector('ytd-watch-metadata').addEventListener('click', () => { reachedYouTube = true; });

    shadowButton(toggle.element).click();
    assert.equal(calls, 1);
    assert.equal(reachedYouTube, false);
  });

  it('sizes the ring and the Return YouTube Dislike bar to segment + pill', () => {
    const toggle = Toggle.create({ onToggle() {} });
    toggle.element.getBoundingClientRect = () => ({ left: 100, right: 144 });
    document.getElementById('pill').getBoundingClientRect = () => ({ left: 144, right: 300.4 });
    toggle.mount();
    assert.equal(toggle.element.shadowRoot.querySelector('.ring').style.width, '200px');
    assert.equal(document.querySelector('ytd-watch-metadata').style.getPropertyValue('--yt-auto-like-width'), '200px');
  });

  it('replaces YouTube\'s rim light with one around segment + pill', () => {
    const metadata = document.querySelector('ytd-watch-metadata');
    const pill = document.getElementById('pill');
    const toggle = Toggle.create({ onToggle() {} });
    toggle.element.getBoundingClientRect = () => ({ left: 100, right: 144 });
    pill.getBoundingClientRect = () => ({ left: 144, right: 300.4 });
    const light = toggle.element.shadowRoot.querySelector('.light');

    toggle.mount();
    assert.equal(light.hidden, true, 'a layout without the rim light');
    assert.equal(metadata.hasAttribute('data-yt-auto-like-light'), false);

    pill.innerHTML = '<yt-light-shape><div></div></yt-light-shape>';
    toggle.mount();
    assert.equal(light.hidden, false);
    assert.equal(light.style.width, '200px');
    assert.equal(page.window.getComputedStyle(pill.firstChild).visibility, 'hidden');

    toggle.remove();
    assert.equal(metadata.hasAttribute('data-yt-auto-like-light'), false);
    assert.notEqual(page.window.getComputedStyle(pill.firstChild).visibility, 'hidden');
  });

  it('never hides a rim light element that holds the buttons', () => {
    document.getElementById('pill').innerHTML = '<yt-light-shape><button>Like</button></yt-light-shape>';
    const toggle = Toggle.create({ onToggle() {} });
    toggle.mount();
    assert.equal(toggle.element.shadowRoot.querySelector('.light').hidden, true);
    assert.equal(document.querySelector('ytd-watch-metadata').hasAttribute('data-yt-auto-like-light'), false);
  });

  it('injects the page-level style once, including the RYD bar fix', () => {
    Toggle.create({ onToggle() {} });
    Toggle.create({ onToggle() {} });
    const styles = document.querySelectorAll('#yt-auto-like-toggle-style');
    assert.equal(styles.length, 1);
    assert.match(styles[0].textContent, /\.ryd-tooltip[^}]*width: var\(--yt-auto-like-width, auto\) !important/);
  });

  it('remove() takes it out and un-fuses the pill', () => {
    const metadata = document.querySelector('ytd-watch-metadata');
    const toggle = Toggle.create({ onToggle() {} });
    toggle.mount();
    toggle.remove();
    assert.equal(document.querySelector('yt-auto-like-toggle'), null);
    assert.equal(metadata.hasAttribute('data-yt-auto-like-fused'), false);
    assert.equal(metadata.style.getPropertyValue('--yt-auto-like-width'), '');
  });

  it('removeAll() clears leftovers from a previous page', () => {
    const toggle = Toggle.create({ onToggle() {} });
    toggle.mount();
    document.body.append(document.createElement('yt-auto-like-toggle'));
    Toggle.removeAll();
    assert.equal(document.querySelectorAll('yt-auto-like-toggle').length, 0);
    assert.equal(document.querySelector('ytd-watch-metadata').hasAttribute('data-yt-auto-like-fused'), false);
  });

  it('draws an outline heart when off and a filled one when on (CSS)', () => {
    const toggle = Toggle.create({ onToggle() {} });
    const { shadowRoot } = toggle.element;
    assert.ok(shadowRoot.querySelector('.icon-off'));
    assert.ok(shadowRoot.querySelector('.icon-on'));
    const css = shadowRoot.querySelector('style').textContent;
    assert.doesNotMatch(css, /:host-context/, 'not supported in Firefox');
  });
});

describe('channel page button', () => {
  beforeEach(() => open(CHANNEL_HTML));

  it('gets light-on-dark colors in dark mode', () => {
    const button = Toggle.createChannelButton({ onToggle() {} });
    button.mount();
    assertDarkColors(button.element);
  });

  it('mounts right after Subscribe', () => {
    const button = Toggle.createChannelButton({ onToggle() {} });
    assert.equal(button.mount(), true);
    assert.equal(document.getElementById('subscribe').nextElementSibling, button.element);
    assert.equal(document.getElementById('join').previousElementSibling, button.element);
  });

  it('stays after Subscribe when mounted repeatedly', () => {
    const button = Toggle.createChannelButton({ onToggle() {} });
    button.mount();
    button.mount();
    const actions = document.querySelector('yt-flexible-actions-view-model');
    assert.deepEqual([...actions.children].map((el) => el.id || el.tagName.toLowerCase()),
      ['subscribe', 'yt-auto-like-channel-toggle', 'join']);
  });

  it('returns false on pages without the channel header', () => {
    document.querySelector('ytd-browse').setAttribute('hidden', '');
    assert.equal(Toggle.createChannelButton({ onToggle() {} }).mount(), false);
  });

  it('shows "Auto-like" / "Auto-liking" and toggles on click', () => {
    let calls = 0;
    const button = Toggle.createChannelButton({ onToggle() { calls += 1; } });
    const inner = shadowButton(button.element);
    const label = () => button.element.shadowRoot.querySelector('span').textContent;

    inner.click();
    assert.equal(calls, 0, 'disabled until update()');

    button.update({ enabled: false, channelName: 'Chan' });
    assert.equal(label(), 'Auto-like');
    assert.equal(inner.getAttribute('aria-pressed'), 'false');
    button.update({ enabled: true, channelName: 'Chan' });
    assert.equal(label(), 'Auto-liking');
    assert.equal(inner.getAttribute('aria-label'), 'Auto-like is on for Chan. Click to turn off.');

    inner.click();
    assert.equal(calls, 1);
  });

  it('removeAllChannelButtons() removes every button', () => {
    Toggle.createChannelButton({ onToggle() {} }).mount();
    Toggle.removeAllChannelButtons();
    assert.equal(document.querySelector('yt-auto-like-channel-toggle'), null);
  });
});
