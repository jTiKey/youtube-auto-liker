'use strict';

const { describe, it, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { createFakeChrome } = require('./helpers/fake-chrome');
const { createPage, waitUntil, sleep } = require('./helpers/dom');

// ---- Fixtures ----------------------------------------------------------------

// A minimal YouTube watch page with the parts content.js reads.
function watchPage({ videoId = 'VIDEO000001', renderedId = videoId, channel = '/@chan', channelName = 'Chan Name',
  title = 'My video', pressed = false, bell = null } = {}) {
  return `
    <ytd-watch-flexy video-id="${renderedId}"></ytd-watch-flexy>
    <ytd-watch-metadata>
      <div id="title"><h1>${title}</h1></div>
      <div id="owner">
        <ytd-channel-name><a href="${channel}">${channelName}</a></ytd-channel-name>
        ${bell === null ? '' : `<div id="notification-preference-button"><button aria-label="${bell}"></button></div>`}
      </div>
      <div id="menu">
        <segmented-like-dislike-button-view-model>
          <like-button-view-model><button aria-pressed="${pressed}">Like</button></like-button-view-model>
        </segmented-like-dislike-button-view-model>
      </div>
    </ytd-watch-metadata>`;
}

function channelPage({ handle = '@chan', name = 'Chan Name', bell = null } = {}) {
  return `
    <ytd-browse page-subtype="channels">
      <yt-page-header-view-model>
        <h1>${name}</h1>
        <yt-content-metadata-view-model><span>${handle}</span><span>1.2M subscribers</span></yt-content-metadata-view-model>
        <yt-flexible-actions-view-model><div><button${bell === null ? '' : ` aria-label="${bell}"`}>Subscribed</button></div></yt-flexible-actions-view-model>
      </yt-page-header-view-model>
    </ytd-browse>`;
}

// Records what content.js asks of ytAutoLikeToggle instead of building UI.
function createToggleStub() {
  const stub = {
    toggles: [],
    channelButtons: [],
    removeAllCalls: 0,
    removeAllChannelButtonsCalls: 0,
    create({ onToggle }) {
      const toggle = fakeControl(onToggle);
      stub.toggles.push(toggle);
      return toggle;
    },
    createChannelButton({ onToggle }) {
      const button = fakeControl(onToggle);
      stub.channelButtons.push(button);
      return button;
    },
    removeAll() { stub.removeAllCalls += 1; },
    removeAllChannelButtons() { stub.removeAllChannelButtonsCalls += 1; },
  };
  return stub;
}

function fakeControl(onToggle) {
  const control = {
    onToggle,
    state: null,
    mounts: 0,
    removed: false,
    update(state) { control.state = { ...state }; },
    mount() { control.mounts += 1; return true; },
    remove() { control.removed = true; },
  };
  return control;
}

// Opens `url` with `html`, loads the real storage.js and content.js, and
// stubs the toggle and tutorial.
let page = null;
function open({ url = 'https://www.youtube.com/watch?v=VIDEO000001', html = watchPage(), sync = {}, local = {}, setup = () => {} } = {}) {
  const chrome = createFakeChrome({ sync, local });
  const toggle = createToggleStub();
  const tutorial = { shown: 0, hidden: 0, maybeShow() { tutorial.shown += 1; }, hide() { tutorial.hidden += 1; } };
  page = createPage({ url, html, chrome, globals: { ytAutoLikeToggle: toggle, ytAutoLikeTutorial: tutorial } });

  // Like YouTube, flip aria-pressed when the like button is clicked.
  const clicks = [];
  page.document.addEventListener('click', (e) => {
    const button = e.target.closest('like-button-view-model button');
    if (!button) return;
    clicks.push(e.target.ownerDocument.defaultView.location.search);
    button.setAttribute('aria-pressed', String(button.getAttribute('aria-pressed') !== 'true'));
  }, true);

  setup(page.document);
  page.load('i18n.js', 'collaborators.js', 'storage.js', 'content.js');
  return { page, chrome, toggle, tutorial, clicks, document: page.document };
}

afterEach(() => {
  if (page) page.close();
  page = null;
});

const ENABLED = { 'channel:/@chan': { name: 'Chan Name', addedAt: 1 } };
const historyEntry = (extra) => ({
  'video:VIDEO000001': { title: 'My video', channelId: '/@chan', channelName: 'Chan Name', reason: 'channel is on', likedAt: 1, ...extra },
});
const state = (document) => document.querySelector('ytd-watch-metadata').getAttribute('data-yt-auto-like');
const likeButton = (document) => document.querySelector('like-button-view-model button');

// Waits for content.js to finish setting up the toggle for this video.
const toggleReady = (toggle, index = 0) =>
  waitUntil(() => toggle.toggles[index] && toggle.toggles[index].state, { message: 'toggle' });

// ---- Watch page ------------------------------------------------------------------

describe('watch page', () => {
  it('likes a video from an auto-liked channel and records it', async () => {
    const { chrome, toggle, clicks, document } = open({ sync: ENABLED });
    await waitUntil(() => chrome.storage.local.data.get('video:VIDEO000001'), { message: 'history entry' });

    assert.equal(clicks.length, 1);
    assert.equal(likeButton(document).getAttribute('aria-pressed'), 'true');
    assert.equal(state(document), 'liked');
    const { likedAt, ...entry } = chrome.storage.local.data.get('video:VIDEO000001');
    assert.deepEqual(entry, { title: 'My video', channelId: '/@chan', channelName: 'Chan Name', reason: 'channel is on' });
    assert.equal(typeof likedAt, 'number');
    assert.deepEqual(toggle.toggles[0].state, { enabled: true, channelName: 'Chan Name' });
    assert.ok(toggle.toggles[0].mounts >= 1);
  });

  it('leaves videos from other channels alone', async () => {
    const { chrome, toggle, clicks, document } = open({ sync: { 'channel:/@other': { name: 'Other' } } });
    await toggleReady(toggle);
    await sleep(50);

    assert.equal(clicks.length, 0);
    assert.equal(state(document), null);
    assert.deepEqual(chrome.storage.local.dump(), {});
    assert.deepEqual(toggle.toggles[0].state, { enabled: false, channelName: 'Chan Name' });
  });

  it('does not click a video the user already liked', async () => {
    const { chrome, toggle, clicks, document } = open({ sync: ENABLED, html: watchPage({ pressed: true }) });
    await toggleReady(toggle);
    await sleep(50);

    assert.equal(clicks.length, 0);
    assert.equal(likeButton(document).getAttribute('aria-pressed'), 'true');
    assert.equal(state(document), null, 'liked by the user, so not gold');
    assert.deepEqual(chrome.storage.local.dump(), {});
  });

  it('shows gold for a video in the history', async () => {
    const { toggle, clicks, document } = open({ sync: ENABLED, local: historyEntry(), html: watchPage({ pressed: true }) });
    await toggleReady(toggle);
    assert.equal(state(document), 'liked');
    assert.equal(clicks.length, 0);
  });

  it('does not like again a video the user unliked after it was auto-liked', async () => {
    const { chrome, toggle, clicks, document } = open({ sync: ENABLED, local: historyEntry() });
    await toggleReady(toggle);
    await sleep(50);

    assert.equal(clicks.length, 0);
    assert.equal(likeButton(document).getAttribute('aria-pressed'), 'false');
    assert.equal(chrome.storage.local.data.get('video:VIDEO000001').likedAt, 1, 'history entry untouched');
  });

  it('reads the channel ID from /channel/ links and strips a trailing slash', async () => {
    const { toggle, clicks } = open({
      sync: { 'channel:/channel/UC123': { name: 'C' } },
      html: watchPage({ channel: '/channel/UC123/' }),
    });
    await toggleReady(toggle);
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('waits until the page has switched to the requested video', async () => {
    const { toggle, clicks, document } = open({ sync: ENABLED, html: watchPage({ renderedId: 'OLDVIDEO001' }) });
    await sleep(400);
    assert.equal(clicks.length, 0, 'must not like the previous video still on screen');
    assert.equal(toggle.toggles.length, 0);

    document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'VIDEO000001');
    await waitUntil(() => clicks.length === 1, { message: 'like after render' });
  });

  describe('with several channels', () => {
    const row = (name, handle, id) => ({
      listItemViewModel: {
        title: {
          content: name,
          commandRuns: [{ onTap: { innertubeCommand: { browseEndpoint: { canonicalBaseUrl: `/channel/${id}` } } } }],
        },
        rendererContext: handle && {
          commandContext: { onTap: { innertubeCommand: { browseEndpoint: { canonicalBaseUrl: `/${handle}` } } } },
        },
      },
    });
    const ownerData = (...listItems) => ({
      navigationEndpoint: { showDialogCommand: { panelLoadingStrategy: { inlineContent: {
        dialogViewModel: { customContent: { listViewModel: { listItems } } },
      } } } },
    });
    const COLLAB = ownerData(row('Chan Name', '@chan', 'UC1'), row('Guest', '@guest', 'UC2'), row('No Handle', null, 'UC3'));
    // The owner row of a collaboration; `stale` is a hidden link left over
    // from the previous video.
    const setOwner = (document, data, stale = '') => {
      document.querySelector('#owner').innerHTML = `<ytd-video-owner-renderer>
        <yt-attributed-string><a role="button">Chan Name and 2 more</a></yt-attributed-string>
        <ytd-channel-name hidden>${stale}</ytd-channel-name></ytd-video-owner-renderer>`;
      document.querySelector('ytd-video-owner-renderer').data = data;
    };
    const setup = (document) => setOwner(document, COLLAB, '<a href="/@stale">Stale</a>');

    it("turns on the video's own channel, ignoring a stale link", async () => {
      const { chrome, toggle, clicks } = open({ setup });
      await toggleReady(toggle);
      assert.deepEqual(toggle.toggles[0].state, { enabled: false, channelName: 'Chan Name' });
      assert.equal(clicks.length, 0);
      await toggle.toggles[0].onToggle();
      assert.deepEqual(Object.keys(chrome.storage.sync.dump()), ['channel:/@chan']);
      assert.equal(clicks.length, 1);
    });

    for (const [name, id] of [['Guest', '/@guest'], ['No Handle', '/channel/UC3']]) {
      it(`likes the video when only the collaborator ${id} is on`, async () => {
        const { chrome, toggle, clicks } = open({ setup, sync: { [`channel:${id}`]: { name } } });
        await waitUntil(() => chrome.storage.local.data.get('video:VIDEO000001'), { message: 'history entry' });
        assert.equal(clicks.length, 1);
        assert.equal(chrome.storage.local.data.get('video:VIDEO000001').channelId, id);
        assert.deepEqual(toggle.toggles[0].state, { enabled: true, channelName: name });
        await toggle.toggles[0].onToggle();
        assert.ok(!chrome.storage.sync.data.has(`channel:${id}`));
      });
    }

    it('ignores the bell', async () => {
      const { chrome, toggle, clicks } = open({
        setup: (document) => {
          setup(document);
          document.querySelector('#owner').insertAdjacentHTML('beforeend',
            '<div id="notification-preference-button"><button aria-label="Current setting is all notifications."></button></div>');
        },
      });
      await toggleReady(toggle);
      await sleep(300);
      assert.equal(clicks.length, 0);
      assert.deepEqual(chrome.storage.sync.dump(), {});
    });

    it('uses the link again on the next, regular video', async () => {
      const { toggle, document } = open({ setup });
      await toggleReady(toggle);
      setOwner(document, { navigationEndpoint: { browseEndpoint: {} } }, '<a href="/@next">Next</a>');
      document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'VIDEO000002');
      page.navigate('/watch?v=VIDEO000002');
      await toggleReady(toggle, 1);
      assert.equal(toggle.toggles[1].state.channelName, 'Next');
    });
  });

  it('shows the tutorial check once the toggle is set up', async () => {
    const { toggle, tutorial } = open();
    await toggleReady(toggle);
    assert.equal(tutorial.shown, 1);
  });

  it('injects the gold style once', async () => {
    const { toggle, document } = open({ sync: ENABLED });
    await toggleReady(toggle);
    const styles = document.querySelectorAll('#yt-auto-like-style');
    assert.equal(styles.length, 1);
    assert.match(styles[0].textContent, /\[data-yt-auto-like="liked"\][^{]*aria-pressed="true"[^{]*\{\s*fill: #ffd700 !important/);
  });

  it('keeps the toggle mounted while the user stays on the video', async () => {
    const { toggle } = open();
    await toggleReady(toggle);
    const before = toggle.toggles[0].mounts;
    await sleep(600);
    assert.ok(toggle.toggles[0].mounts >= before + 2, 're-mounts every poll');
  });
});

// ---- Turning a channel on and off ------------------------------------------------

describe('heart toggle', () => {
  it('turning a channel on saves it and likes the current video', async () => {
    const { chrome, toggle, clicks } = open();
    await toggleReady(toggle);

    await toggle.toggles[0].onToggle();
    assert.deepEqual(toggle.toggles[0].state, { enabled: true, channelName: 'Chan Name' });
    assert.equal(chrome.storage.sync.data.get('channel:/@chan').name, 'Chan Name');
    await waitUntil(() => chrome.storage.local.data.get('video:VIDEO000001'), { message: 'history entry' });
    assert.equal(clicks.length, 1);
    assert.equal(chrome.storage.local.data.get('video:VIDEO000001').reason, 'channel turned on');
  });

  it('turning a channel on likes even a video the user unliked before', async () => {
    const { toggle, clicks } = open({ local: historyEntry() });
    await toggleReady(toggle);
    await toggle.toggles[0].onToggle();
    await waitUntil(() => clicks.length === 1, { message: 'explicit like' });
  });

  it('turning a channel off removes it without unliking', async () => {
    const { chrome, toggle, clicks, document } = open({ sync: ENABLED, html: watchPage({ pressed: true }) });
    await toggleReady(toggle);

    await toggle.toggles[0].onToggle();
    assert.deepEqual(toggle.toggles[0].state, { enabled: false, channelName: 'Chan Name' });
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
    assert.equal(clicks.length, 0);
    assert.equal(likeButton(document).getAttribute('aria-pressed'), 'true');
  });

  it('reverts the toggle if saving fails', async () => {
    const { chrome, toggle, clicks } = open();
    await toggleReady(toggle);

    chrome.storage.sync.failNext = 'QUOTA_BYTES quota exceeded';
    await toggle.toggles[0].onToggle();
    assert.deepEqual(toggle.toggles[0].state, { enabled: false, channelName: 'Chan Name' });
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
    await sleep(50);
    assert.equal(clicks.length, 0);
  });

  it('follows changes made elsewhere (popup, another tab) without liking', async () => {
    const { chrome, toggle, clicks } = open();
    await toggleReady(toggle);

    chrome.storage.sync.set({ 'channel:/@chan': { name: 'Chan Name', addedAt: 2 } });
    await waitUntil(() => toggle.toggles[0].state.enabled, { message: 'toggle on' });
    chrome.storage.sync.remove('channel:/@chan');
    await waitUntil(() => !toggle.toggles[0].state.enabled, { message: 'toggle off' });
    assert.equal(clicks.length, 0);
  });

  it('ignores changes to other channels', async () => {
    const { chrome, toggle } = open();
    await toggleReady(toggle);
    chrome.storage.sync.set({ 'channel:/@other': { name: 'Other' } });
    await sleep(50);
    assert.equal(toggle.toggles[0].state.enabled, false);
  });
});

// ---- SPA navigation ----------------------------------------------------------------

describe('navigation', () => {
  it('handles the next video after SPA navigation', async () => {
    const { chrome, toggle, clicks, document, page: p } = open({ sync: ENABLED });
    await waitUntil(() => clicks.length === 1, { message: 'first like' });

    // YouTube swaps the video in place.
    document.querySelector('ytd-watch-flexy').setAttribute('video-id', 'VIDEO000002');
    document.querySelector('#title h1').textContent = 'Second video';
    likeButton(document).setAttribute('aria-pressed', 'false');
    p.navigate('/watch?v=VIDEO000002');

    await waitUntil(() => chrome.storage.local.data.get('video:VIDEO000002'), { message: 'second like' });
    assert.equal(clicks.length, 2);
    assert.equal(chrome.storage.local.data.get('video:VIDEO000002').title, 'Second video');
    assert.equal(toggle.toggles.length, 2);
    await waitUntil(() => toggle.toggles[0].removed, { message: 'old toggle removed' });
  });

  it('ignores a repeated navigate event for the same URL', async () => {
    const { toggle, page: p } = open();
    await toggleReady(toggle);
    p.navigate('/watch?v=VIDEO000001');
    await sleep(50);
    assert.equal(toggle.toggles.length, 1);
  });

  it('cleans up when leaving the watch page', async () => {
    const { toggle, tutorial, page: p } = open();
    await toggleReady(toggle);
    const removeAllBefore = toggle.removeAllCalls;

    p.navigate('/feed/subscriptions');
    await waitUntil(() => toggle.toggles[0].removed, { message: 'toggle removed' });
    assert.ok(toggle.removeAllCalls > removeAllBefore);
    assert.equal(tutorial.hidden, 1);
  });

  it('does nothing on pages that are neither videos nor channels', async () => {
    const { toggle, chrome } = open({ url: 'https://www.youtube.com/', html: watchPage(), sync: ENABLED });
    await sleep(100);
    assert.equal(toggle.toggles.length, 0);
    assert.equal(toggle.channelButtons.length, 0);
    assert.deepEqual(chrome.storage.local.dump(), {});
  });
});

// ---- Bell trigger -------------------------------------------------------------

const BELL_ALL = 'Current setting is all notifications. Tap to change your notification setting for Chan Name';
const BELL_PERSONALIZED = 'Current setting is personalized notifications. Tap to change';
const OPTED_OUT = { 'bellOff:/@chan': { at: 1 } };

describe('bell trigger (bellAutoLike setting)', () => {
  const ALL = BELL_ALL;
  const PERSONALIZED = BELL_PERSONALIZED;

  it('turns auto-like on for the channel and likes the video', async () => {
    const { chrome, toggle, clicks } = open({ html: watchPage({ bell: ALL }) });
    await waitUntil(() => chrome.storage.local.data.get('video:VIDEO000001'), { message: 'bell like' });
    assert.equal(clicks.length, 1);
    assert.equal(chrome.storage.local.data.get('video:VIDEO000001').reason, 'bell set to "All"');
    assert.equal(chrome.storage.sync.data.get('channel:/@chan').source, 'bell');
    assert.equal(chrome.storage.sync.data.get('channel:/@chan').name, 'Chan Name');
    await waitUntil(() => toggle.toggles[0].state.enabled, { message: 'heart on' });
  });

  it('turns the channel on when the user switches the bell to "All"', async () => {
    const { chrome, toggle, clicks, document } = open({ html: watchPage({ bell: PERSONALIZED }) });
    await toggleReady(toggle);
    await sleep(300);
    assert.equal(clicks.length, 0);
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);

    document.querySelector('#notification-preference-button button').setAttribute('aria-label', ALL);
    await waitUntil(() => clicks.length === 1, { message: 'like after switch' });
    assert.ok(chrome.storage.sync.data.has('channel:/@chan'));
    assert.equal(toggle.toggles[0].state.enabled, true);
  });

  it('does not turn a channel back on after the user turned it off', async () => {
    const { chrome, toggle, clicks } = open({ sync: OPTED_OUT, html: watchPage({ bell: ALL }) });
    await toggleReady(toggle);
    await sleep(300);
    assert.equal(clicks.length, 0);
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
    assert.equal(toggle.toggles[0].state.enabled, false);
  });

  it('switching the bell to "All" again overrides the user\'s earlier "off"', async () => {
    const { chrome, toggle, clicks, document } = open({ sync: OPTED_OUT, local: historyEntry(), html: watchPage({ bell: PERSONALIZED }) });
    await toggleReady(toggle);
    await sleep(300);

    document.querySelector('#notification-preference-button button').setAttribute('aria-label', ALL);
    await waitUntil(() => clicks.length === 1, { message: 'explicit like after switch' });
    assert.ok(chrome.storage.sync.data.has('channel:/@chan'));
    assert.equal(chrome.storage.sync.data.has('bellOff:/@chan'), false);
  });

  it('turning the heart off stops the bell from turning it back on', async () => {
    const { chrome, toggle } = open({ html: watchPage({ bell: ALL, pressed: true }) });
    await waitUntil(() => toggle.toggles[0] && toggle.toggles[0].state && toggle.toggles[0].state.enabled, { message: 'heart on by bell' });

    await toggle.toggles[0].onToggle();
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
    assert.ok(chrome.storage.sync.data.has('bellOff:/@chan'));
    await sleep(400);
    assert.equal(toggle.toggles[0].state.enabled, false, 'stays off while the bell is still on "All"');
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);

    await toggle.toggles[0].onToggle(); // and turning it on again clears the mark
    assert.equal(chrome.storage.sync.data.has('bellOff:/@chan'), false);
  });

  it('ignores a hidden bell (channel not subscribed)', async () => {
    const { chrome, toggle, clicks, document } = open({ html: watchPage({ bell: ALL }) });
    document.querySelector('#notification-preference-button').style.visibility = 'hidden';
    await toggleReady(toggle);
    await sleep(300);
    assert.equal(clicks.length, 0);
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
  });

  it('does nothing when the setting is off', async () => {
    const { chrome, toggle, clicks } = open({ sync: { settings: { bellAutoLike: false } }, html: watchPage({ bell: ALL }) });
    await toggleReady(toggle);
    await sleep(300);
    assert.equal(clicks.length, 0);
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
  });

  it('follows the setting when it is switched in the popup', async () => {
    const { chrome, toggle, clicks } = open({ sync: { settings: { bellAutoLike: false } }, html: watchPage({ bell: ALL }) });
    await toggleReady(toggle);
    await sleep(300);
    assert.equal(clicks.length, 0);

    chrome.storage.sync.set({ settings: { bellAutoLike: true } });
    await waitUntil(() => clicks.length === 1, { message: 'like after turning the setting on' });
  });

  describe('gold ring on the bell', () => {
    const REASON = "Auto-like is on because this channel's bell is set to All";
    const marked = (document) => document.documentElement.hasAttribute('data-yt-auto-like-bell');
    const bellButton = (document) => document.querySelector('#notification-preference-button button');

    it('marks the bell when it turned the channel on', async () => {
      const { document } = open({ html: watchPage({ bell: ALL }) });
      await waitUntil(() => marked(document), { message: 'bell marked' });
      assert.equal(bellButton(document).title, REASON);
      assert.match(document.getElementById('yt-auto-like-style').textContent,
        /html\[data-yt-auto-like-bell\][^{]*#notification-preference-button button[^{]*\{\s*box-shadow: 0 0 0 2px #e0a800/);
    });

    it('does not mark the bell when the heart turned the channel on', async () => {
      const { document, toggle } = open({ sync: ENABLED, html: watchPage({ bell: ALL }) });
      await toggleReady(toggle);
      await sleep(400);
      assert.equal(marked(document), false);
      assert.equal(bellButton(document).title, '');
    });

    it('removes the mark when the heart is turned off', async () => {
      const { document, toggle } = open({ html: watchPage({ bell: ALL, pressed: true }) });
      await waitUntil(() => marked(document), { message: 'bell marked' });
      await toggle.toggles[0].onToggle();
      await waitUntil(() => !marked(document), { message: 'mark removed' });
      assert.equal(bellButton(document).title, '');
    });

    it('removes the mark when the bell is no longer on "All"', async () => {
      const { document } = open({ html: watchPage({ bell: ALL, pressed: true }) });
      await waitUntil(() => marked(document), { message: 'bell marked' });
      bellButton(document).setAttribute('aria-label', PERSONALIZED);
      await waitUntil(() => !marked(document), { message: 'mark removed' });
    });

    it('removes the mark when the setting is turned off, and on leaving the video', async () => {
      const { chrome, document, page: p } = open({ html: watchPage({ bell: ALL, pressed: true }) });
      await waitUntil(() => marked(document), { message: 'bell marked' });
      chrome.storage.sync.set({ settings: { bellAutoLike: false } });
      await waitUntil(() => !marked(document), { message: 'mark removed (setting off)' });

      chrome.storage.sync.set({ settings: { bellAutoLike: true } });
      await waitUntil(() => marked(document), { message: 'marked again' });
      p.navigate('/feed/subscriptions');
      await waitUntil(() => !marked(document), { message: 'mark removed (left video)' });
    });

    it('follows a bell-added channel that is re-added with the heart', async () => {
      const { chrome, document } = open({ html: watchPage({ bell: ALL, pressed: true }) });
      await waitUntil(() => marked(document), { message: 'bell marked' });
      chrome.storage.sync.set({ 'channel:/@chan': { name: 'Chan Name', addedAt: 5 } }); // from another tab, no source
      await waitUntil(() => !marked(document), { message: 'heart is now the reason' });
    });
  });

  it('turns the channel on but does not like again a video the user unliked', async () => {
    const { chrome, toggle, clicks } = open({ local: historyEntry(), html: watchPage({ bell: ALL }) });
    await waitUntil(() => chrome.storage.sync.data.has('channel:/@chan'), { message: 'channel on' });
    await sleep(300);
    assert.equal(clicks.length, 0);
    assert.equal(toggle.toggles[0].state.enabled, true);
  });
});

// ---- Channel page ----------------------------------------------------------------------

describe('channel page', () => {
  const channelButtonReady = (toggle) =>
    waitUntil(() => toggle.channelButtons[0] && toggle.channelButtons[0].state, { message: 'channel button' });

  it('adds the button next to Subscribe, with the saved state', async () => {
    const { toggle } = open({ url: 'https://www.youtube.com/@chan/videos', html: channelPage(), sync: ENABLED });
    await channelButtonReady(toggle);
    assert.deepEqual(toggle.channelButtons[0].state, { enabled: true, channelName: 'Chan Name' });
    assert.equal(toggle.toggles.length, 0);
  });

  it('saves under the same key the watch page uses', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@chan', html: channelPage() });
    await channelButtonReady(toggle);
    await toggle.channelButtons[0].onToggle();
    assert.deepEqual(toggle.channelButtons[0].state, { enabled: true, channelName: 'Chan Name' });
    assert.equal(chrome.storage.sync.data.get('channel:/@chan').name, 'Chan Name');

    await toggle.channelButtons[0].onToggle();
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
  });

  it('matches the handle case-insensitively and uses the header\'s spelling', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@CHAN', html: channelPage({ handle: '@Chan' }) });
    await channelButtonReady(toggle);
    await toggle.channelButtons[0].onToggle();
    assert.ok(chrome.storage.sync.data.has('channel:/@Chan'));
  });

  it('waits while the header still shows the previous channel', async () => {
    const { toggle, document } = open({ url: 'https://www.youtube.com/@chan', html: channelPage({ handle: '@previous' }) });
    await sleep(400);
    assert.equal(toggle.channelButtons.length, 0);

    document.querySelector('yt-content-metadata-view-model span').textContent = '@chan';
    await channelButtonReady(toggle);
  });

  it('reverts the button if saving fails', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@chan', html: channelPage() });
    await channelButtonReady(toggle);
    chrome.storage.sync.failNext = 'nope';
    await toggle.channelButtons[0].onToggle();
    assert.equal(toggle.channelButtons[0].state.enabled, false);
  });

  it('follows changes made on a watch page in another tab', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@chan', html: channelPage() });
    await channelButtonReady(toggle);
    chrome.storage.sync.set({ 'channel:/@chan': { name: 'Chan Name', addedAt: 3 } });
    await waitUntil(() => toggle.channelButtons[0].state.enabled, { message: 'button on' });
  });

  it('turns the button on when the bell is on "All"', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@chan', html: channelPage({ bell: BELL_ALL }) });
    await waitUntil(() => toggle.channelButtons[0] && toggle.channelButtons[0].state && toggle.channelButtons[0].state.enabled,
      { message: 'button on' });
    assert.equal(chrome.storage.sync.data.get('channel:/@chan').source, 'bell');
  });

  it('respects the user turning the channel off', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@chan', html: channelPage({ bell: BELL_ALL }), sync: OPTED_OUT });
    await channelButtonReady(toggle);
    await sleep(300);
    assert.equal(toggle.channelButtons[0].state.enabled, false);
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
  });

  it('turning the button off records the choice', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@chan', html: channelPage(), sync: ENABLED });
    await channelButtonReady(toggle);
    await toggle.channelButtons[0].onToggle();
    assert.ok(chrome.storage.sync.data.has('bellOff:/@chan'));
  });

  it('marks the Subscribed button when the bell turned the channel on', async () => {
    const { document } = open({ url: 'https://www.youtube.com/@chan', html: channelPage({ bell: BELL_ALL }) });
    await waitUntil(() => document.documentElement.hasAttribute('data-yt-auto-like-bell'), { message: 'marked' });
    assert.equal(document.querySelector('yt-flexible-actions-view-model button').title,
      "Auto-like is on because this channel's bell is set to All");
  });

  it('ignores the bell on a personalized setting', async () => {
    const { chrome, toggle } = open({ url: 'https://www.youtube.com/@chan', html: channelPage({ bell: BELL_PERSONALIZED }) });
    await channelButtonReady(toggle);
    await sleep(300);
    assert.equal(chrome.storage.sync.data.has('channel:/@chan'), false);
  });

  it('removes the button when leaving the channel', async () => {
    const { toggle, page: p } = open({ url: 'https://www.youtube.com/@chan', html: channelPage() });
    await channelButtonReady(toggle);
    p.navigate('/feed/subscriptions');
    await waitUntil(() => toggle.channelButtons[0].removed, { message: 'button removed' });
  });
});

// ---- Channel pictures ------------------------------------------------------------

describe('pictures for the popup', () => {
  const cid = 'UCaaaaaaaaaaaaaaaaaaaaaa';
  const PICTURE = 'https://yt3.ggpht.com/abc=s48-c';
  const thumbnails = [{ url: PICTURE }, { url: 'https://yt3.ggpht.com/abc=s88-c' }];
  // Records what would be downloaded.
  const recordFetch = (document, requests) => {
    document.defaultView.fetch = async (url) => { requests.push(url); throw new Error('offline'); };
  };

  it('are copied on the watch page once the channel is on', async () => {
    const requests = [];
    const html = watchPage().replace(/<ytd-channel-name>[\s\S]*<\/ytd-channel-name>/, '<ytd-video-owner-renderer>$&</ytd-video-owner-renderer>');
    const { toggle } = open({ html, setup: (document) => {
      recordFetch(document, requests);
      document.querySelector('ytd-video-owner-renderer').data =
        { navigationEndpoint: { browseEndpoint: { browseId: cid, canonicalBaseUrl: '/@chan' } }, thumbnail: { thumbnails } };
    } });
    await toggleReady(toggle);
    await sleep(50);
    assert.equal(requests.length, 0, 'channel is off');
    await toggle.toggles[0].onToggle();
    await waitUntil(() => requests.length === 1, { message: 'download' });
    assert.equal(requests[0], 'https://yt3.ggpht.com/abc=s72-c');
  });

  it('are copied on the page of a channel that is already on', async () => {
    const requests = [];
    open({ url: 'https://www.youtube.com/@chan', html: channelPage(), sync: ENABLED, setup: (document) => {
      recordFetch(document, requests);
      document.querySelector('ytd-browse').data = { metadata: { channelMetadataRenderer: {
        externalId: cid, vanityChannelUrl: 'http://www.youtube.com/@chan', avatar: { thumbnails } } } };
    } });
    await waitUntil(() => requests.length === 1, { message: 'download' });
  });
});

// ---- Bell in other languages ----------------------------------------------------

describe('bell with YouTube in another language', () => {
  const JA = { all: '現在の設定はすべての通知です。Chan Name', occasional: '現在の設定はカスタマイズされた通知です。Chan Name', off: '現在の設定は通知なしです。Chan Name' };
  const CHANNEL_URL = 'https://www.youtube.com/@chan';
  const enabledByBell = (chrome) => (chrome.storage.sync.data.get('channel:/@chan') || {}).source === 'bell';
  const bellOf = (document) => document.querySelector('#notification-preference-button button');

  // The data YouTube keeps on its bell element (watch page).
  function addWatchData(document) {
    const renderer = document.createElement('ytd-subscription-notification-toggle-button-renderer-next');
    const button = bellOf(document);
    button.replaceWith(renderer);
    renderer.append(button);
    const state = (iconType, label) => ({ state: { buttonRenderer: { icon: { iconType }, accessibility: { label } } } });
    renderer.data = { states: [state('NOTIFICATIONS_ACTIVE', JA.all), state('NOTIFICATIONS_NONE', JA.occasional), state('NOTIFICATIONS_OFF', JA.off)] };
  }

  function addChannelData(document) {
    document.querySelector('ytd-browse').data = { header: { pageHeaderRenderer: { content: { pageHeaderViewModel: {
      actions: { rows: [{ subscribeButtonViewModel: { bellAccessibilityData: { allLabel: JA.all, occasionalLabel: JA.occasional, offLabel: JA.off } } }] },
    } } } } };
  }

  it('turns the channel on from a video, and when the bell is switched to "All"', async () => {
    const { chrome, clicks, document } = open({ html: watchPage({ bell: JA.occasional }) });
    addWatchData(document);
    await waitUntil(() => bellOf(document).getAttribute('data-yt-auto-like-bell-state') === 'other', { message: 'bell read' });
    await sleep(300);
    assert.equal(enabledByBell(chrome), false);
    bellOf(document).setAttribute('aria-label', JA.all);
    await waitUntil(() => enabledByBell(chrome), { message: 'on by bell' });
    await waitUntil(() => clicks.length === 1, { message: 'liked' });
  });

  it('turns the channel on from its page', async () => {
    const { chrome, document } = open({ url: CHANNEL_URL, html: channelPage({ bell: JA.all }) });
    addChannelData(document);
    await waitUntil(() => enabledByBell(chrome), { message: 'on by bell' });
  });

  it('leaves the channel off on other settings and on labels it does not know', async () => {
    for (const bell of [JA.occasional, JA.off, '現在の設定はすべての通知です。Other channel']) {
      const { chrome, document } = open({ url: CHANNEL_URL, html: channelPage({ bell }) });
      addChannelData(document);
      await sleep(400);
      assert.equal(enabledByBell(chrome), false, bell);
      page.close();
    }
  });
});

// ---- When to like, Shorts, skipping and pausing ----------------------------------

// Gives the page's player a video. play(seconds) moves it on as if watched
// (fast, thanks to the playback rate); jump(seconds) as if skipped.
function addPlayer(document, id, details) {
  const player = document.getElementById(id) || document.body.appendChild(document.createElement('div'));
  player.id = id;
  const video = player.appendChild(document.createElement('video'));
  let position = 0;
  Object.defineProperty(video, 'currentTime', { get: () => position });
  Object.defineProperty(video, 'playbackRate', { value: 100 });
  const info = { videoId: 'VIDEO000001', channelId: 'UCaaaaaaaaaaaaaaaaaaaaaa', author: 'Chan Name',
    title: 'My video', lengthSeconds: '600', ...details };
  player.getPlayerResponse = () => ({ videoDetails: info });
  return {
    player,
    info,
    async play(seconds) {
      for (let left = seconds; left > 0; left -= 10) {
        position += Math.min(10, left);
        await sleep(300);
      }
    },
    async jump(seconds) { position += seconds; await sleep(300); },
  };
}

function openWithPlayer(settings, details, options = {}) {
  let player;
  const opened = open({
    sync: { ...ENABLED, settings }, ...options,
    setup: (document) => { player = addPlayer(document, 'movie_player', details); },
  });
  return { ...opened, player };
}

const PAUSE = 60 * 60 * 1000;
const changeSettings = (chrome, settings) => chrome.storage.sync.set({ settings });

describe('like timer', { concurrency: false }, () => {
  it('likes only after the time has been watched', async () => {
    const { toggle, clicks, player } = openWithPlayer({ likeAfter: '30' });
    await toggleReady(toggle);
    await sleep(300);
    await player.play(20);
    assert.equal(clicks.length, 0);
    await player.play(10);
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it("doesn't count skipped parts or ads", async () => {
    const { toggle, clicks, player } = openWithPlayer({ likeAfter: '30' });
    await toggleReady(toggle);
    await sleep(300);
    await player.jump(300);
    player.player.classList.add('ad-showing');
    await player.play(40);
    player.player.classList.remove('ad-showing');
    await sleep(300);
    assert.equal(clicks.length, 0);
    await player.play(30);
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('takes a part of the length, and less than the time for short videos', async () => {
    const { toggle, clicks, player } = openWithPlayer({ likeAfter: '50%' }, { lengthSeconds: '40' });
    await toggleReady(toggle);
    await sleep(300);
    await player.play(10);
    assert.equal(clicks.length, 0);
    await player.play(10);
    await waitUntil(() => clicks.length === 1, { message: 'like at half' });
    page.close();

    const short = openWithPlayer({ likeAfter: '300' }, { lengthSeconds: '20' });
    await toggleReady(short.toggle);
    await sleep(300);
    await short.player.play(18);
    await waitUntil(() => short.clicks.length === 1, { message: 'like near the end' });
  });

  it('waits a minute for a part of a live stream', async () => {
    const { toggle, clicks, player } = openWithPlayer({ likeAfter: '50%' }, { lengthSeconds: '0', isLive: true });
    await toggleReady(toggle);
    await sleep(300);
    await player.play(50);
    assert.equal(clicks.length, 0);
    await player.play(10);
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('waits while the player still has another video', async () => {
    const { toggle, clicks, player } = openWithPlayer({ likeAfter: '30' }, { videoId: 'OTHER000001' });
    await toggleReady(toggle);
    await player.play(40);
    assert.equal(clicks.length, 0);
  });

  it('likes right away when the heart is turned on', async () => {
    const { toggle, clicks } = openWithPlayer({ likeAfter: '90%' }, {}, { sync: { settings: { likeAfter: '90%' } } });
    await toggleReady(toggle);
    toggle.toggles[0].onToggle();
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('leaves a video alone that the user likes and unlikes while it waits', async () => {
    const { chrome, toggle, clicks, player, document } = openWithPlayer({ likeAfter: '30' });
    await toggleReady(toggle);
    likeButton(document).setAttribute('aria-pressed', 'true');
    await sleep(300);
    likeButton(document).setAttribute('aria-pressed', 'false');
    await player.play(40);
    assert.equal(clicks.length, 0);
    assert.deepEqual(chrome.storage.local.dump(), {});
  });
});

describe('skipping and pausing', () => {
  const stays = async (settings, details) => {
    const { toggle, clicks } = openWithPlayer(settings, details);
    await toggleReady(toggle);
    await sleep(600);
    return clicks.length === 0;
  };

  it('skips live streams only when set', async () => {
    assert.equal(await stays({ skipLive: true }, { isLive: true, lengthSeconds: '0' }), true);
    page.close();
    assert.equal(await stays({ skipLive: true }, {}), false);
    page.close();
    assert.equal(await stays({}, { isLive: true, lengthSeconds: '0' }), false);
  });

  it('skips videos under the minimum length, but not live streams', async () => {
    assert.equal(await stays({ minLength: 60 }, { lengthSeconds: '59' }), true);
    page.close();
    assert.equal(await stays({ minLength: 60 }, { lengthSeconds: '60' }), false);
    page.close();
    assert.equal(await stays({ minLength: 60 }, { lengthSeconds: '0', isLive: true }), false);
  });

  it('likes nothing while paused, and goes on when resumed', async () => {
    const { chrome, toggle, clicks } = openWithPlayer({ pausedUntil: Date.now() + PAUSE });
    await toggleReady(toggle);
    await sleep(600);
    assert.equal(clicks.length, 0);
    changeSettings(chrome, { pausedUntil: 0 });
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('goes on by itself when the pause is over', async () => {
    const { clicks } = openWithPlayer({ pausedUntil: Date.now() + 700 });
    await sleep(400);
    assert.equal(clicks.length, 0);
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it("the bell doesn't turn channels on while paused", async () => {
    const { chrome, toggle } = open({
      sync: { settings: { pausedUntil: Date.now() + PAUSE } },
      html: watchPage({ bell: 'Current setting is all notifications.' }),
    });
    await toggleReady(toggle);
    await sleep(600);
    assert.equal(toggle.toggles[0].state.enabled, false);
    changeSettings(chrome, { pausedUntil: 0 });
    await waitUntil(() => toggle.toggles[0].state.enabled, { message: 'on after the pause' });
  });
});

describe('renamed channels', () => {
  it('knows a handle with non-Latin letters from the link and from the channel page', async () => {
    const { clicks, toggle } = open({ html: watchPage({ channel: encodeURI('/@あ') }), sync: { 'channel:/@あ': { name: 'A' } } });
    await waitUntil(() => clicks.length === 1, { message: 'like' });
    assert.equal(toggle.toggles[0].state.enabled, true);
  });

  it('keeps liking a channel whose handle changed', async () => {
    const cid = 'UCaaaaaaaaaaaaaaaaaaaaaa';
    const html = watchPage().replace(/<ytd-channel-name>[\s\S]*<\/ytd-channel-name>/, '<ytd-video-owner-renderer>$&</ytd-video-owner-renderer>');
    const { chrome, clicks } = open({
      html,
      sync: { 'channel:/@before': { name: 'Chan Name', addedAt: 1, cid } },
      setup: (document) => {
        document.querySelector('ytd-video-owner-renderer').data =
          { navigationEndpoint: { browseEndpoint: { browseId: cid, canonicalBaseUrl: '/@chan' } } };
      },
    });
    await waitUntil(() => clicks.length === 1, { message: 'like' });
    assert.deepEqual(Object.keys(chrome.storage.sync.dump()), ['channel:/@chan']);
  });
});

describe('Shorts', () => {
  // YouTube uses the same elements for every Short.
  const shortPage = (channel = '/@chan') => `
    <ytd-shorts-carousel><ytd-reel-video-renderer-cow>
      <div id="shorts-player"></div>
      <h2>With <a href="/@guest">@guest</a></h2>
      <yt-reel-channel-bar-view-model><a href="${channel}/shorts">${channel}</a></yt-reel-channel-bar-view-model>
      <reel-action-bar-view-model><like-button-view-model><button aria-pressed="false">Like</button></like-button-view-model></reel-action-bar-view-model>
    </ytd-reel-video-renderer-cow></ytd-shorts-carousel>`;
  function openShort({ settings = {}, sync = ENABLED, details = {}, channel, local } = {}) {
    let player;
    const opened = open({
      url: 'https://www.youtube.com/shorts/SHORT000001', html: shortPage(channel), local, sync: { ...sync, settings },
      setup: (document) => {
        player = addPlayer(document, 'shorts-player', { videoId: 'SHORT000001', title: 'My short', lengthSeconds: '30', ...details });
      },
    });
    return { ...opened, player };
  }
  const shortState = (document) => document.querySelector('ytd-reel-video-renderer-cow').getAttribute('data-yt-auto-like');

  it('likes a Short from an auto-liked channel and records it', async () => {
    const { chrome, clicks, document } = openShort({ settings: { minLength: 600 } });
    await waitUntil(() => chrome.storage.local.data.get('video:SHORT000001'), { message: 'history entry' });
    assert.equal(clicks.length, 1);
    assert.equal(shortState(document), 'liked');
    const { likedAt, ...entry } = chrome.storage.local.data.get('video:SHORT000001');
    assert.deepEqual(entry, { title: 'My short', channelId: '/@chan', channelName: 'Chan Name', reason: 'channel is on' });
  });

  it('ignores other channels, also when they mention an auto-liked one', async () => {
    const { clicks } = openShort({ sync: { 'channel:/@guest': { name: 'Guest' } } });
    await sleep(900);
    assert.equal(clicks.length, 0);
  });

  it('can be turned off, and on again while watching', async () => {
    const { chrome, clicks } = openShort({ settings: { likeShorts: false } });
    await sleep(900);
    assert.equal(clicks.length, 0);
    changeSettings(chrome, { likeShorts: true });
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('follows the timer', async () => {
    const { clicks, player } = openShort({ settings: { likeAfter: '50%' } });
    await sleep(900);
    await player.play(10);
    assert.equal(clicks.length, 0);
    await player.play(5);
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('handles the next Short in the same elements, once its data is there', async () => {
    const { clicks, player, document } = openShort();
    await waitUntil(() => clicks.length === 1, { message: 'first like' });
    page.navigate('/shorts/SHORT000002');
    await sleep(600);
    assert.equal(shortState(document), null);
    assert.equal(clicks.length, 1);
    document.querySelector('yt-reel-channel-bar-view-model a').setAttribute('href', '/@stranger/shorts');
    likeButton(document).setAttribute('aria-pressed', 'false');
    player.info.videoId = 'SHORT000002';
    await sleep(900);
    assert.equal(clicks.length, 1);

    page.navigate('/shorts/SHORT000003');
    document.querySelector('yt-reel-channel-bar-view-model a').setAttribute('href', '/@chan/shorts');
    player.info.videoId = 'SHORT000003';
    await waitUntil(() => clicks.length === 2, { message: 'like of the third' });
  });

  it("doesn't press the previous Short's button while it's still on screen", async () => {
    const { clicks, player, document } = openShort({ details: { videoId: 'OTHER000001' } });
    const bar = document.querySelector('reel-action-bar-view-model');
    const belongsTo = (videoId) => { bar.data = { buttonViewModels: [{ likeButtonViewModel: { target: { videoId } } }] }; };
    belongsTo('SHORT000000');
    player.info.videoId = 'SHORT000001';
    await sleep(900);
    assert.equal(clicks.length, 0);
    belongsTo('SHORT000001');
    await waitUntil(() => clicks.length === 1, { message: 'like' });
  });

  it('leaves a Short alone that was liked before and unliked since', async () => {
    const { clicks, document } = openShort({ local: { 'video:SHORT000001': { title: 'x', likedAt: 1 } } });
    await waitUntil(() => shortState(document) === 'liked', { message: 'gold' });
    await sleep(400);
    assert.equal(clicks.length, 0);
  });
});
