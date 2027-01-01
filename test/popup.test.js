'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { createPage, waitUntil, readFile } = require('./helpers/dom');

// popup.html's <body>, without its <script> tags (they're loaded below).
const POPUP_BODY = readFile('popup.html')
  .match(/<body[^>]*>([\s\S]*)<\/body>/)[1]
  .replace(/<script[\s\S]*?<\/script>/g, '');
const POPUP_STYLE = readFile('popup.html').match(/<style>[\s\S]*?<\/style>/)[0];

let page;
function open({ sync = {}, local = {}, query = '', background } = {}) {
  const chrome = createFakeChrome({ sync, local });
  if (background) chrome.runtime.sendMessage = background;
  page = createPage({
    url: `chrome-extension://test-extension-id/popup.html${query}`,
    html: POPUP_STYLE + POPUP_BODY,
    chrome,
  });
  const { window } = page;
  const closed = { value: false };
  window.close = () => { closed.value = true; };
  const clipboard = [];
  Object.defineProperty(window.navigator, 'clipboard', {
    value: { writeText: async (text) => { clipboard.push(text); } },
  });
  const downloads = [];
  window.URL.createObjectURL = (blob) => { downloads.push({ blob }); return 'blob:test'; };
  window.URL.revokeObjectURL = () => {};
  window.HTMLAnchorElement.prototype.click = function click() {
    Object.assign(downloads[downloads.length - 1], { name: this.download, href: this.href });
  };
  page.load('i18n.js', 'storage.js', 'popup.js');
  return { chrome, document: page.document, closed, clipboard, downloads };
}
afterEach(() => page.close());

const $ = (document, id) => document.getElementById(id);
const rows = (document, id) => [...$(document, id).querySelectorAll('li')];
const rowText = (li) => li.querySelector('.main a').textContent;

const channels = (...entries) =>
  Object.fromEntries(entries.map(([id, name, addedAt]) => [`channel:${id}`, { name, addedAt }]));
const videos = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [
  `video:video${String(i).padStart(6, '0')}`,
  { title: `Video ${i}`, channelId: '/@chan', channelName: 'Chan', reason: 'channel is on', likedAt: 1000 + i },
]));

describe('popup: channels tab', () => {
  it('lists channels newest first with links and handles', async () => {
    const { document } = open({ sync: channels(['/@older', 'Older', 1], ['/channel/UC1', 'By ID', 2]) });
    await waitUntil(() => rows(document, 'channels').length === 2, { message: 'rows' });

    const [first, second] = rows(document, 'channels');
    assert.equal(rowText(first), 'By ID');
    assert.equal(first.querySelector('a').href, 'https://www.youtube.com/channel/UC1/videos');
    assert.match(first.querySelector('.sub').textContent, /^Added /);
    assert.equal(rowText(second), 'Older');
    assert.equal(second.querySelector('.sub').textContent, '@older');
    assert.equal($(document, 'channels-count').textContent, ' 2');
    assert.equal($(document, 'channels-empty').hidden, true);
  });

  it('shows the empty state with no channels', async () => {
    const { document } = open();
    await waitUntil(() => !$(document, 'channels-empty').hidden, { message: 'empty state' });
    assert.equal($(document, 'channels').hidden, true);
    assert.equal($(document, 'channels-count').textContent, '');
  });

  it('× stops auto-liking a channel and updates the list', async () => {
    const { document, chrome } = open({ sync: channels(['/@a', 'A', 1], ['/@b', 'B', 2]) });
    await waitUntil(() => rows(document, 'channels').length === 2, { message: 'rows' });
    const removeA = rows(document, 'channels')[1].querySelector('button');
    assert.equal(removeA.getAttribute('aria-label'), 'Stop auto-liking A');

    removeA.click();
    await waitUntil(() => rows(document, 'channels').length === 1, { message: 'row removed' });
    assert.equal(chrome.storage.sync.data.has('channel:/@a'), false);
    assert.equal(rowText(rows(document, 'channels')[0]), 'B');
  });

  it('removing a channel stops the bell from turning it back on', async () => {
    const { document, chrome } = open({ sync: channels(['/@a', 'A', 1]) });
    await waitUntil(() => rows(document, 'channels').length === 1, { message: 'row' });
    rows(document, 'channels')[0].querySelector('button').click();
    await waitUntil(() => chrome.storage.sync.data.has('bellOff:/@a'), { message: 'opt-out saved' });
  });

  it('marks channels the bell turned on', async () => {
    const { document } = open({ sync: { 'channel:/@b': { name: 'B', addedAt: 1, source: 'bell' } } });
    await waitUntil(() => rows(document, 'channels').length === 1, { message: 'row' });
    assert.equal(rows(document, 'channels')[0].querySelector('.sub').textContent, '@b · via bell');
  });

  it('does not render channel names as HTML', async () => {
    const { document } = open({ sync: channels(['/@x', '<img src=x onerror=alert(1)>', 1]) });
    await waitUntil(() => rows(document, 'channels').length === 1, { message: 'row' });
    assert.equal(document.querySelector('#channels img'), null);
    assert.equal(rowText(rows(document, 'channels')[0]), '<img src=x onerror=alert(1)>');
  });
});

describe('popup: history tab', () => {
  it('shows 10 videos at a time, newest first, with "Show more"', async () => {
    const { document } = open({ local: videos(23) });
    await waitUntil(() => rows(document, 'history').length === 10, { message: 'first page' });
    assert.equal(rowText(rows(document, 'history')[0]), 'Video 22');
    assert.equal($(document, 'history-count').textContent, ' 23');
    assert.equal($(document, 'show-more').hidden, false);
    assert.equal($(document, 'show-more').textContent, 'Show 10 more');

    $(document, 'show-more').click();
    await waitUntil(() => rows(document, 'history').length === 20, { message: 'second page' });
    assert.equal($(document, 'show-more').textContent, 'Show 3 more');

    $(document, 'show-more').click();
    await waitUntil(() => rows(document, 'history').length === 23, { message: 'all' });
    assert.equal($(document, 'show-more').hidden, true);
  });

  it('links each video and shows its channel', async () => {
    const { document } = open({ local: videos(1) });
    await waitUntil(() => rows(document, 'history').length === 1, { message: 'row' });
    const [row] = rows(document, 'history');
    assert.equal(row.querySelector('a').href, 'https://www.youtube.com/watch?v=video000000');
    assert.match(row.querySelector('.sub').textContent, /^Chan · /);
  });

  it('keeps the expanded page when a video is removed', async () => {
    const { document, chrome } = open({ local: videos(15) });
    await waitUntil(() => rows(document, 'history').length === 10, { message: 'first page' });
    $(document, 'show-more').click();
    await waitUntil(() => rows(document, 'history').length === 15, { message: 'expanded' });

    rows(document, 'history')[0].querySelector('button').click();
    await waitUntil(() => rows(document, 'history').length === 14, { message: 'row removed' });
    assert.equal(chrome.storage.local.data.has('video:video000014'), false);
  });

  it('"Clear history" needs a second click', async () => {
    const { document, chrome } = open({ local: { ...videos(3), installId: 'id' } });
    await waitUntil(() => rows(document, 'history').length === 3, { message: 'rows' });

    $(document, 'clear-history').click();
    assert.equal($(document, 'clear-history').textContent, 'Click again to clear');
    assert.equal(rows(document, 'history').length, 3);

    $(document, 'clear-history').click();
    await waitUntil(() => !$(document, 'history-empty').hidden, { message: 'empty state' });
    assert.equal($(document, 'history-footer').hidden, true);
    assert.deepEqual(Object.keys(chrome.storage.local.dump()), ['installId']);
  });
});

describe('popup: tabs', () => {
  it('starts on Channels and switches tabs on click', () => {
    const { document } = open();
    assert.equal($(document, 'panel-channels').hidden, false);
    assert.equal($(document, 'panel-backup').hidden, true);

    $(document, 'tab-backup').click();
    assert.equal($(document, 'panel-backup').hidden, false);
    assert.equal($(document, 'panel-channels').hidden, true);
    assert.equal($(document, 'tab-backup').getAttribute('aria-selected'), 'true');
    assert.equal($(document, 'tab-channels').getAttribute('aria-selected'), 'false');
  });

  it('opens a tab from ?tab= and ignores unknown ones', () => {
    let { document } = open({ query: '?full=1&tab=backup&replace=1' });
    assert.equal($(document, 'panel-backup').hidden, false);
    assert.equal($(document, 'replace').checked, true);
    assert.ok(document.body.classList.contains('full'));
    page.close();

    ({ document } = open({ query: '?tab=nope' }));
    assert.equal($(document, 'panel-channels').hidden, false);
    assert.equal(document.body.classList.contains('full'), false);
  });
});

describe('popup: settings tab', () => {
  it('has the bell setting on by default', async () => {
    const { document } = open({ query: '?tab=settings' });
    assert.equal($(document, 'panel-settings').hidden, false);
    await waitUntil(() => $(document, 'setting-bell').checked, { message: 'switch on' });
  });

  it('shows a saved "off" and saves changes', async () => {
    const { document, chrome } = open({ sync: { settings: { bellAutoLike: false } } });
    const input = $(document, 'setting-bell');
    input.checked = true; // so the test can see renderSettings() set it to off
    await waitUntil(() => !input.checked, { message: 'switch off' });

    input.click();
    await waitUntil(() => chrome.storage.sync.data.get('settings')?.bellAutoLike === true, { message: 'saved on' });
    input.click();
    await waitUntil(() => chrome.storage.sync.data.get('settings')?.bellAutoLike === false, { message: 'saved off' });
  });

  it('reverts the switch if saving fails', async () => {
    const { document, chrome } = open();
    const input = $(document, 'setting-bell');
    await waitUntil(() => input.checked, { message: 'switch on' });
    chrome.storage.sync.failNext = 'nope';
    input.click();
    assert.equal(input.checked, false);
    await waitUntil(() => input.checked, { message: 'reverted' });
    assert.equal(chrome.storage.sync.data.has('settings'), false);
  });

  it('shows the saved picture of a channel, or its initial', async () => {
    const data = 'data:image/png;base64,AAAA';
    const { document, chrome } = open({
      sync: channels(['/@a', 'Alpha', 2], ['/@b', '«бета»', 1]),
      local: { 'picture:/@a': { url: 'x', data }, 'picture:/@gone': { url: 'x', data } },
    });
    await waitUntil(() => rows(document, 'channels').length === 2, { message: 'rows' });
    const [a, b] = rows(document, 'channels').map((li) => li.querySelector('.avatar'));
    assert.equal(a.src, data);
    assert.equal(b.textContent, 'Б');
    await waitUntil(() => !chrome.storage.local.data.has('picture:/@gone'), { message: 'old picture removed' });
    chrome.storage.local.set({ 'picture:/@b': { url: 'x', data } });
    await waitUntil(() => document.querySelectorAll('#channels img').length === 2, { message: 'new picture shown' });
  });

  it("shows the channel's picture or initial in the history", async () => {
    const data = 'data:image/png;base64,AAAA';
    const video = (channelId, channelName, likedAt) => ({ title: 'Video', channelId, channelName, reason: 'x', likedAt });
    const { document } = open({
      sync: channels(['/@a', 'Alpha', 1]),
      local: {
        'picture:/@a': { url: 'x', data },
        'video:video000001': video('/@a', 'Alpha', 3),
        'video:video000002': video('/@off', 'Off', 2),
        'video:video000003': { title: 'Old entry', likedAt: 1 },
      },
    });
    await waitUntil(() => rows(document, 'history').length === 3, { message: 'rows' });
    const [a, off, old] = rows(document, 'history').map((li) => li.querySelector('.avatar'));
    assert.equal(a.src, data);
    assert.equal(off.textContent, 'O');
    assert.equal(old.textContent, '#');
  });

  it('hides each explanation behind an "i" that shows it', async () => {
    const { document } = open({ query: '?tab=settings' });
    await waitUntil(() => $(document, 'setting-bell').checked, { message: 'settings shown' });
    const settings = [...document.querySelectorAll('.setting, .backup .heading')];
    assert.equal(settings.length, 13, '9 settings and 4 backup sections');
    $(document, 'drive').hidden = false; // as when sync is available
    const display = (el) => document.defaultView.getComputedStyle(el).display;
    settings.forEach((setting) => {
      $(document, setting.closest('section').id.replace('panel', 'tab')).click(); // hidden tabs can't be focused
      const hint = setting.querySelector('.hint');
      const info = setting.querySelector('.info');
      assert.equal(display(hint), 'none');
      info.focus();
      assert.equal(display(hint), 'block');
      info.blur();
      assert.equal(display(hint), 'none');
      assert.equal(info.getAttribute('aria-labelledby'), hint.id);
    });
  });

  it('clicking the "i" does not flip the switch, clicking the label does', async () => {
    const { document } = open({ query: '?tab=settings' });
    const input = $(document, 'setting-bell');
    await waitUntil(() => input.checked, { message: 'switch on' });
    const setting = input.closest('.setting');
    setting.querySelector('.info').click();
    assert.equal(input.checked, true);
    setting.querySelector('.label').click();
    assert.equal(input.checked, false);
  });

  it('"Show again" resets the tutorial', async () => {
    const { document, chrome } = open({ local: { tutorialSeen: true, installId: 'x' }, query: '?tab=settings' });
    $(document, 'show-tutorial').click();
    await waitUntil(() => !chrome.storage.local.data.has('tutorialSeen'), { message: 'flag cleared' });
    await waitUntil(() => $(document, 'tutorial-status').textContent.startsWith('Done.'), { message: 'status' });
    assert.equal(chrome.storage.local.data.get('installId'), 'x');
  });

  it('has a Ko-fi support link that opens in a new tab', () => {
    const { document } = open({ query: '?tab=settings' });
    const link = $(document, 'support-kofi');
    assert.match(link.href, /^https:\/\/ko-fi\.com\/[^/]+$/);
    assert.equal(link.target, '_blank');
    assert.match(link.rel, /noopener/);
    assert.equal(link.querySelector('img').getAttribute('src'), 'icons/kofi-button.png');
  });

  it('has a Ko-fi icon in the header pointing to the same page', () => {
    const { document } = open();
    const icon = $(document, 'support-header');
    assert.equal(icon.href, $(document, 'support-kofi').href);
    assert.equal(icon.target, '_blank');
    assert.ok(icon.getAttribute('aria-label'));
  });

  it('follows changes made in another window', async () => {
    const { document, chrome } = open();
    await waitUntil(() => $(document, 'setting-bell').checked, { message: 'switch on' });
    chrome.storage.sync.set({ settings: { bellAutoLike: false } });
    await waitUntil(() => !$(document, 'setting-bell').checked, { message: 'switch off' });
  });
});

describe('popup: backup tab', () => {
  // Simulates picking a file in the (hidden) file input.
  async function pickFile(document, contents) {
    const input = $(document, 'import-file');
    const text = typeof contents === 'string' ? contents : JSON.stringify(contents);
    Object.defineProperty(input, 'files', { configurable: true, value: [{ text: async () => text }] });
    input.dispatchEvent(new document.defaultView.Event('change'));
    await waitUntil(() => !$(document, 'import').disabled && $(document, 'backup-status').textContent !== 'Importing…',
      { message: 'import done' });
    return $(document, 'backup-status');
  }

  const exportFile = (extra = {}) => ({
    app: 'youtube-auto-like',
    format: 1,
    installId: 'abcdef12-3456-4789-8abc-def012345678',
    channels: [{ id: '/@new', name: 'New', addedAt: 5 }],
    history: [{ id: 'video000001', title: 'One', likedAt: 6 }, { id: 'video000002', title: 'Two', likedAt: 7 }],
    ...extra,
  });

  it('shows the install ID and copies it', async () => {
    const { document, chrome, clipboard } = open({ query: '?tab=backup' });
    await waitUntil(() => $(document, 'install-id').textContent !== '…', { message: 'install ID' });
    const id = $(document, 'install-id').textContent;
    assert.equal(id, chrome.storage.local.data.get('installId'));

    $(document, 'copy-id').click();
    await waitUntil(() => $(document, 'copy-id').textContent === 'Copied', { message: 'copied' });
    assert.deepEqual(clipboard, [id]);
  });

  it('exports a dated JSON file', async () => {
    const { document, downloads } = open({ sync: channels(['/@a', 'A', 1]), local: videos(2) });
    $(document, 'export').click();
    await waitUntil(() => $(document, 'backup-status').textContent, { message: 'status' });

    assert.equal($(document, 'backup-status').textContent, 'Exported 1 channel and 2 videos.');
    assert.match($(document, 'backup-status').className, /\bok\b/);
    assert.equal(downloads.length, 1);
    assert.match(downloads[0].name, /^youtube-auto-like-\d{4}-\d{2}-\d{2}\.json$/);
    assert.equal(downloads[0].href, 'blob:test');
    const data = JSON.parse(await downloads[0].blob.text());
    assert.equal(data.app, 'youtube-auto-like');
    assert.deepEqual(data.channels.map((c) => c.id), ['/@a']);
    assert.equal(data.history.length, 2);
  });

  it('Import in the toolbar popup continues in a full tab', () => {
    const { document, chrome, closed } = open();
    $(document, 'replace').checked = true;
    $(document, 'import').click();
    assert.deepEqual(chrome.tabs.created.map((props) => props.url), [
      'chrome-extension://test-extension-id/popup.html?full=1&tab=backup&replace=1',
    ]);
    assert.equal(closed.value, true);
  });

  it('Import in the full tab opens the file picker, after confirming a replace', () => {
    const { document } = open({ query: '?full=1&tab=backup' });
    let pickerOpened = 0;
    $(document, 'import-file').click = () => { pickerOpened += 1; };

    $(document, 'import').click();
    assert.equal(pickerOpened, 1, 'merge: no confirmation needed');

    $(document, 'replace').checked = true;
    $(document, 'import').click();
    assert.equal(pickerOpened, 1);
    assert.equal($(document, 'import').textContent, 'Click again: this replaces your data');
    $(document, 'import').click();
    assert.equal(pickerOpened, 2);
  });

  it('changing the replace box resets the confirmation', () => {
    const { document } = open({ query: '?full=1' });
    $(document, 'import-file').click = () => {};
    $(document, 'replace').checked = true;
    $(document, 'import').click();
    $(document, 'replace').dispatchEvent(new document.defaultView.Event('change'));
    assert.equal($(document, 'import').textContent, 'Import from file…');
  });

  it('merges an imported file and reports what happened', async () => {
    const { document, chrome } = open({
      query: '?full=1',
      sync: channels(['/@mine', 'Mine', 1]),
      local: { 'video:video000001': { title: 'Local', likedAt: 1 } },
    });
    const status = await pickFile(document, exportFile());
    assert.equal(status.textContent, 'Imported 1 channel and 1 video (1 already here, kept as they were). From install abcdef12…');
    assert.match(status.className, /\bok\b/);
    assert.ok(chrome.storage.sync.data.has('channel:/@mine'));
    assert.ok(chrome.storage.sync.data.has('channel:/@new'));
    assert.equal(chrome.storage.local.data.get('video:video000001').title, 'Local');
    await waitUntil(() => rows(document, 'channels').length === 2, { message: 'list refreshed' });
  });

  it('replaces data when the box is ticked', async () => {
    const { document, chrome } = open({ query: '?full=1', sync: channels(['/@mine', 'Mine', 1]) });
    $(document, 'replace').checked = true;
    const status = await pickFile(document, exportFile({ installId: '' }));
    assert.equal(status.textContent, 'Replaced with 1 channel and 2 videos.');
    assert.equal(chrome.storage.sync.data.has('channel:/@mine'), false);
  });

  for (const [name, contents, message] of [
    ['not JSON', '{oops', 'This file is not valid JSON.'],
    ['another app\'s file', { hello: 1 }, 'This file is not a YouTube Auto-Like export.'],
    ['a newer format', { app: 'youtube-auto-like', format: 2 }, 'This export was made by a newer version of the extension. Update it first.'],
  ]) {
    it(`rejects ${name} and changes nothing`, async () => {
      const { document, chrome } = open({ query: '?full=1', sync: channels(['/@mine', 'Mine', 1]) });
      const before = chrome.storage.sync.dump();
      const status = await pickFile(document, contents);
      assert.equal(status.textContent, message);
      assert.match(status.className, /\berror\b/);
      assert.deepEqual(chrome.storage.sync.dump(), before);
      assert.equal($(document, 'import').disabled, false);
    });
  }
});

describe('popup: search', () => {
  const type = (document, id, value) => {
    $(document, id).value = value;
    $(document, id).dispatchEvent(new page.window.Event('input'));
  };
  const many = channels(...Array.from({ length: 12 }, (_, i) => [`/@c${i}`, `Channel ${i}`, i + 1]));

  it('is only shown for long lists', async () => {
    const { document } = open({ sync: channels(['/@a', 'A', 1]), local: videos(11) });
    await waitUntil(() => rows(document, 'channels').length === 1 && rows(document, 'history').length, { message: 'rows' });
    assert.equal($(document, 'channels-search').hidden, true);
    assert.equal($(document, 'history-search').hidden, false);
  });

  it('finds channels by name or handle and says when there are none', async () => {
    const { document } = open({ sync: many });
    await waitUntil(() => rows(document, 'channels').length === 12, { message: 'rows' });
    type(document, 'channels-search', ' CHANNEL 11');
    await waitUntil(() => rows(document, 'channels').length === 1, { message: 'one' });
    type(document, 'channels-search', '@c3');
    await waitUntil(() => rowText(rows(document, 'channels')[0]) === 'Channel 3', { message: 'by handle' });
    assert.equal($(document, 'channels-count').textContent, ' 12');
    type(document, 'channels-search', 'zzz');
    await waitUntil(() => !$(document, 'channels-none').hidden, { message: 'nothing found' });
    assert.equal($(document, 'channels-empty').hidden, true);
    assert.equal($(document, 'channels-search').hidden, false);
  });

  it('searches the whole history, not only the page shown', async () => {
    const { document } = open({ local: videos(300) });
    await waitUntil(() => rows(document, 'history').length, { message: 'rows' });
    type(document, 'history-search', 'video 7');
    await waitUntil(() => rowText(rows(document, 'history')[0]) === 'Video 79', { message: 'found' });
    assert.equal($(document, 'show-more').textContent, 'Show 1 more'); // Video 7
    $(document, 'show-more').click();
    await waitUntil(() => rows(document, 'history').length === 11, { message: 'all found' });
    assert.equal($(document, 'show-more').hidden, true);
  });

  it('opens the subscriptions page to add channels', async () => {
    const { document, chrome } = open();
    $(document, 'add-subscriptions').click();
    assert.deepEqual(chrome.tabs.created.map(({ url }) => url), ['https://www.youtube.com/feed/channels#yt-auto-like']);
  });
});

describe('popup: when to like and pausing', () => {
  const change = (document, id, value) => {
    const el = $(document, id);
    if (el.type === 'checkbox') el.checked = value;
    else el.value = value;
    el.dispatchEvent(new page.window.Event('change'));
  };
  const saved = (chrome) => chrome.storage.sync.data.get('settings') || {};

  it('shows and saves the settings', async () => {
    const { document, chrome } = open({ sync: { settings: { likeAfter: '50%', likeShorts: false, minLength: 180, skipLive: true } } });
    await waitUntil(() => $(document, 'setting-like-after').value === '50%', { message: 'shown' });
    assert.equal($(document, 'setting-shorts').checked, false);
    assert.equal($(document, 'setting-live').checked, true);
    assert.equal($(document, 'setting-min-length').value, '180');

    change(document, 'setting-like-after', '30');
    await waitUntil(() => saved(chrome).likeAfter === '30', { message: 'timer' });
    change(document, 'setting-min-length', '60');
    await waitUntil(() => saved(chrome).minLength === 60, { message: 'length' });
    change(document, 'setting-shorts', true);
    await waitUntil(() => saved(chrome).likeShorts === true, { message: 'Shorts' });
    change(document, 'setting-live', false);
    await waitUntil(() => saved(chrome).skipLive === false, { message: 'live' });
  });

  it('pauses, says until when, and resumes', async () => {
    const { document, chrome } = open();
    await waitUntil(() => $(document, 'setting-like-after').value === '0', { message: 'shown' });
    assert.equal($(document, 'paused').hidden, true);

    change(document, 'setting-pause', '1');
    await waitUntil(() => !$(document, 'paused').hidden, { message: 'banner' });
    const left = saved(chrome).pausedUntil - Date.now();
    assert.ok(left > 59 * 60000 && left <= 60 * 60000);
    assert.match($(document, 'paused-text').textContent, /^Auto-like is paused until .+\.$/);
    assert.equal($(document, 'setting-pause').value, '1');

    change(document, 'setting-pause', 'forever');
    await waitUntil(() => $(document, 'paused-text').textContent === 'Auto-like is paused.', { message: 'forever' });

    $(document, 'resume').click();
    await waitUntil(() => $(document, 'paused').hidden, { message: 'resumed' });
    assert.equal(saved(chrome).pausedUntil, 0);
    assert.equal($(document, 'setting-pause').value, '');
  });

  it('shows no banner for a pause that is over', async () => {
    const { document } = open({ sync: { settings: { pausedUntil: 5, likeAfter: '30' } } });
    await waitUntil(() => $(document, 'setting-like-after').value === '30', { message: 'shown' });
    assert.equal($(document, 'paused').hidden, true);
  });
});

describe('popup: Google Drive sync', () => {
  // respond(message) plays background.js.
  const openWith = async (respond) => {
    const sent = [];
    const opened = open({ background: async (message) => { sent.push(message); return respond(message); } });
    await waitUntil(() => sent.length, { message: 'status asked' });
    await new Promise((resolve) => { setTimeout(resolve, 20); });
    return { ...opened, sent };
  };
  const visible = (document) => ['drive', 'drive-connect', 'drive-connected', 'drive-sync']
    .filter((id) => !$(document, id).hidden);

  it('is hidden when there is no background script or no client ID', async () => {
    const { document } = await openWith(() => ({ available: false, state: null }));
    assert.equal($(document, 'drive').hidden, true);
  });

  it('connects, then shows the account and the last sync', async () => {
    const state = { email: 'me@example.com', lastSync: 1000 };
    const { document, sent } = await openWith(({ type }) => ({ available: true, state: type === 'drive-connect' ? state : null }));
    assert.deepEqual(visible(document), ['drive', 'drive-connect']);
    $(document, 'drive-connect').click();
    await waitUntil(() => !$(document, 'drive-connected').hidden, { message: 'connected' });
    assert.deepEqual(visible(document), ['drive', 'drive-connected', 'drive-sync']);
    assert.equal($(document, 'drive-account').textContent, 'me@example.com');
    assert.match($(document, 'drive-status').textContent, /^Last synced: /);

    $(document, 'drive-delete').checked = true;
    $(document, 'drive-disconnect').click();
    await waitUntil(() => $(document, 'drive-connected').hidden, { message: 'disconnected' });
    assert.equal(sent.at(-1).deleteCopy, true);
  });

  it('offers to sign in again, and explains errors', async () => {
    const { document } = await openWith(() => ({ available: true, state: { email: 'me@example.com', error: { code: 'auth' } } }));
    assert.deepEqual(visible(document), ['drive', 'drive-connect', 'drive-connected']);
    assert.equal($(document, 'drive-connect').textContent, 'Sign in again');
    assert.equal($(document, 'drive-status').textContent, 'Google needs you to sign in again.');
  });

  it('shows the details of an unexpected error', async () => {
    const { document } = await openWith(() => ({
      available: true, state: { email: 'me@example.com', error: { code: 'other', detail: 'Google Drive 403' } },
    }));
    assert.equal($(document, 'drive-status').textContent, 'Sync failed: Google Drive 403');
  });
});
