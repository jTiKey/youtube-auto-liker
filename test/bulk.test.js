'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { createPage, waitUntil, sleep } = require('./helpers/dom');

const cidOf = (letter) => `UC${letter.repeat(22)}`;
const SUBSCRIPTIONS = [
  { handle: '/@alpha', cid: cidOf('a'), name: 'Alpha', bell: 2 },
  { handle: '/@beta', cid: cidOf('b'), name: 'Beta', bell: 3 },
  { handle: null, cid: cidOf('c'), name: 'No handle', bell: 2 },
  { handle: '/@delta', cid: cidOf('d'), name: 'Delta', bell: 0 },
];

// The parts of YouTube's data that collaborators.js reads.
const rendererData = ({ handle, cid, name, bell }) => ({
  channelId: cid,
  title: { simpleText: name },
  navigationEndpoint: { browseEndpoint: { browseId: cid, ...(handle ? { canonicalBaseUrl: handle } : {}) } },
  subscribeButton: { subscribeButtonRenderer: { notificationPreferenceButton: { subscriptionNotificationToggleButtonRenderer: {
    currentStateId: bell,
    states: [[2, 'NOTIFICATIONS_ACTIVE'], [3, 'NOTIFICATIONS_NONE'], [0, 'NOTIFICATIONS_OFF']]
      .map(([stateId, iconType]) => ({ stateId, state: { buttonRenderer: { icon: { iconType } } } })),
  } } } },
});

let page;
function open({ url = 'https://www.youtube.com/feed/channels', sync = {} } = {}) {
  const chrome = createFakeChrome({ sync });
  page = createPage({ url, chrome, html: `
    <ytd-browse page-subtype="subscriptions-channels"><ytd-section-list-renderer><div id="contents">
      ${'<ytd-channel-renderer></ytd-channel-renderer>'.repeat(SUBSCRIPTIONS.length)}
    </div></ytd-section-list-renderer></ytd-browse>` });
  page.document.querySelectorAll('ytd-channel-renderer').forEach((el, i) => { el.data = rendererData(SUBSCRIPTIONS[i]); });
  page.load('i18n.js', 'collaborators.js', 'storage.js', 'bulk.js');
  return { chrome, document: page.document };
}
afterEach(() => page.close());

const host = () => page.document.querySelector('yt-auto-like-bulk');
const $ = (selector) => host().shadowRoot.querySelector(selector);
const boxes = () => [...host().shadowRoot.querySelectorAll('li')].map((li) => ({
  name: li.querySelector('.name').textContent, box: li.querySelector('input'), hidden: li.hidden, bell: !!li.querySelector('svg'),
}));
const ticked = () => boxes().filter(({ box }) => box.checked).map(({ name }) => name);
const channelsIn = (chrome) => Object.keys(chrome.storage.sync.dump()).filter((k) => k.startsWith('channel:')).sort();
const listed = () => waitUntil(() => host() && boxes().length === SUBSCRIPTIONS.length, { message: 'list' });

describe('adding channels from the subscriptions page', () => {
  it('shows a button that opens the list, with saved channels ticked', async () => {
    open({ sync: { 'channel:/@alpha': { name: 'Alpha' }, 'channel:/@olddelta': { name: 'Delta', cid: cidOf('d') } } });
    await waitUntil(host, { message: 'button' });
    assert.equal($('#panel').hidden, true);
    $('#open').click();
    await listed();
    assert.deepEqual(boxes().map(({ name }) => name), ['Alpha', 'Beta', 'No handle', 'Delta']);
    assert.deepEqual(boxes().map(({ bell }) => bell), [true, false, true, false]);
    assert.deepEqual(ticked(), ['Alpha', 'Delta']);
    assert.equal($('.status').textContent, '2 selected');
    assert.equal($('#save').disabled, true);
  });

  it('opens by itself from the popup link', async () => {
    open({ url: 'https://www.youtube.com/feed/channels#yt-auto-like' });
    await listed();
    assert.equal($('#panel').hidden, false);
  });

  it('copies the pictures of the channels that are on, for the popup', async () => {
    open({ sync: { 'channel:/@olddelta': { name: 'Delta', cid: cidOf('d') } } });
    const requests = [];
    page.window.fetch = async (url) => { requests.push(url); throw new Error('offline'); };
    page.document.querySelectorAll('ytd-channel-renderer').forEach((el, i) => {
      el.data.thumbnail = { thumbnails: [{ url: `//yt3.googleusercontent.com/p${i}=s88-c` }] };
    });
    await waitUntil(host, { message: 'button' });
    $('#open').click();
    await waitUntil(() => requests.length, { message: 'download' });
    await sleep(30);
    assert.deepEqual(requests, ['https://yt3.googleusercontent.com/p3=s72-c']);
  });

  it('adds the channels with the bell on All', async () => {
    const { chrome } = open({ url: 'https://www.youtube.com/feed/channels#yt-auto-like' });
    await listed();
    assert.equal($('#bell').textContent, 'Tick bell on All (2)');
    $('#bell').click();
    $('#save').click();
    await waitUntil(() => $('.status').textContent.startsWith('Saved: 2 added, 0 removed'), { message: 'saved' });
    assert.deepEqual(channelsIn(chrome), ['channel:/@alpha', `channel:/channel/${cidOf('c')}`]);
    assert.equal(chrome.storage.sync.dump()['channel:/@alpha'].cid, cidOf('a'));
    assert.equal($('#save').disabled, true);
  });

  it('removes unticked channels, under the handle they were saved with, and leaves others', async () => {
    const { chrome } = open({
      url: 'https://www.youtube.com/feed/channels#yt-auto-like',
      sync: { 'channel:/@olddelta': { name: 'Delta', cid: cidOf('d') }, 'channel:/@elsewhere': { name: 'Not subscribed' } },
    });
    await listed();
    $('#none').click();
    $('#save').click();
    await waitUntil(() => $('.status').textContent.startsWith('Saved: 0 added, 1 removed'), { message: 'saved' });
    assert.deepEqual(channelsIn(chrome), ['channel:/@elsewhere']);
    assert.equal(chrome.storage.sync.dump()['bellOff:/@olddelta'].cid, cidOf('d'));
  });

  it('ticks only the channels that match the filter', async () => {
    open({ url: 'https://www.youtube.com/feed/channels#yt-auto-like' });
    await listed();
    $('#search').value = 'ta';
    $('#search').dispatchEvent(new page.window.Event('input'));
    assert.deepEqual(boxes().filter(({ hidden }) => !hidden).map(({ name }) => name), ['Beta', 'Delta']);
    $('#all').click();
    assert.deepEqual(ticked(), ['Beta', 'Delta']);
  });

  it('says so when saving fails, and keeps the choice', async () => {
    const { chrome } = open({ url: 'https://www.youtube.com/feed/channels#yt-auto-like' });
    await listed();
    $('#all').click();
    chrome.storage.sync.failNext = 'QUOTA';
    $('#save').click();
    await waitUntil(() => $('.status').classList.contains('error'), { message: 'error' });
    assert.match($('.status').textContent, /^Couldn't save: .*QUOTA/);
    assert.equal(ticked().length, 4);
    assert.equal($('#save').disabled, false);
  });

  it('goes away on other pages and comes back', async () => {
    open();
    await waitUntil(host, { message: 'button' });
    page.navigate('/');
    assert.equal(host(), null);
    await sleep(50);
    page.navigate('/feed/channels');
    assert.ok(host());
  });
});
