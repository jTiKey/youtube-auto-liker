(() => {
  'use strict';

  const LIKED_COLOR = '#ffd700';         // video was liked by the extension
  const ALREADY_LIKED_COLOR = '#aaf4f4'; // video was already liked
  const TIMEOUT_MS = 15000;              // give up waiting for the page after this
  const POLL_MS = 250;

  // The state is stored on <ytd-watch-metadata>, which survives SPA navigation
  // and re-renders of the like button, unlike the button element itself.
  const STATE_ATTR = 'data-yt-auto-like';
  const STYLE_ID = 'yt-auto-like-style';

  const METADATA_SELECTOR = 'ytd-watch-metadata';
  const LIKE_BUTTON_SELECTOR =
    '#menu .ytLikeButtonViewModelHost button, #menu like-button-view-model button';
  const CHANNEL_LINK_SELECTOR = '#owner ytd-channel-name a[href], #owner a[href^="/@"], #owner a[href^="/channel/"]';

  const log = (...args) => console.debug('[yt-auto-like]', ...args);

  let currentRun = null;
  let lastHref = null;

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const like = `${METADATA_SELECTOR}[${STATE_ATTR}="%s"] like-button-view-model button[aria-pressed="true"] svg path`;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    // Colour is applied only while the button is pressed, so un-liking restores
    // the default look. !important beats inline fills set by animated icons.
    style.textContent = `
      ${METADATA_SELECTOR}[${STATE_ATTR}] like-button-view-model button svg path {
        transition: fill 1s ease-in-out;
      }
      ${like.replace('%s', 'liked')} { fill: ${LIKED_COLOR} !important; }
      ${like.replace('%s', 'already')} { fill: ${ALREADY_LIKED_COLOR} !important; }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function getVideoId() {
    if (location.pathname !== '/watch') return null;
    return new URLSearchParams(location.search).get('v');
  }

  // After SPA navigation the previous video's DOM can linger briefly; make sure
  // the watch page has actually switched to the requested video. The channel
  // link is updated in the same render as the video-id attribute.
  function isPageForVideo(videoId) {
    const flexy = document.querySelector('ytd-watch-flexy');
    if (!flexy) return false;
    const renderedId = flexy.getAttribute('video-id');
    return !renderedId || renderedId === videoId;
  }

  function getMetadata() {
    return document.querySelector(METADATA_SELECTOR);
  }

  function findLikeButton() {
    const metadata = getMetadata();
    return metadata && metadata.querySelector(LIKE_BUTTON_SELECTOR);
  }

  // { id: "/@handle" or "/channel/UC…", name } for the current video's channel.
  function getChannel() {
    const metadata = getMetadata();
    const link = metadata && metadata.querySelector(CHANNEL_LINK_SELECTOR);
    if (!link) return null;
    const id = new URL(link.href, location.origin).pathname.replace(/\/$/, '');
    if (!id || id === '/') return null;
    const name = (metadata.querySelector('#owner ytd-channel-name')?.innerText || link.innerText || '').trim();
    return { id, name: name || id };
  }

  function setState(state) {
    const metadata = getMetadata();
    if (!metadata) return;
    if (state) metadata.setAttribute(STATE_ATTR, state);
    else metadata.removeAttribute(STATE_ATTR);
  }

  function hasState() {
    const metadata = getMetadata();
    return !!metadata && metadata.hasAttribute(STATE_ATTR);
  }

  // Polls check() until it returns truthy; resolves null on timeout or cancel.
  function waitFor(check, run) {
    return new Promise((resolve) => {
      const started = Date.now();
      const tick = () => {
        if (run.cancelled) return resolve(null);
        const value = check();
        if (value) return resolve(value);
        if (Date.now() - started > TIMEOUT_MS) return resolve(null);
        setTimeout(tick, POLL_MS);
      };
      tick();
    });
  }

  // Likes the video once per page visit; later triggers are no-ops.
  function likeCurrentVideo(videoId, reason) {
    if (getVideoId() !== videoId || hasState()) return;
    const button = findLikeButton();
    if (!button) return log('like button not found for', videoId);
    if (button.getAttribute('aria-pressed') === 'true') {
      setState('already');
      log('already liked', videoId, `(${reason})`);
    } else {
      setState('liked');
      button.click();
      log('liked', videoId, `(${reason})`);
    }
  }

  // ---- Bell trigger (optional, settings.bellAutoLike) ----------------------
  // Likes when the channel's notification bell is set to "All". Kept as an
  // option; disabled by default.

  const BELL_WRAPPER_SELECTOR = '#notification-preference-button';
  const ALL_NOTIFICATIONS_LABEL = 'Current setting is all notifications';

  // YouTube keeps the bell in the DOM for unsubscribed channels and hides it
  // with `visibility: hidden`, so a plain layout check is not enough.
  function isShown(el) {
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    }
    return el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  }

  // Bell label, or null while the bell isn't shown (not subscribed).
  function getBellLabel() {
    const metadata = getMetadata();
    const wrapper = metadata && metadata.querySelector(BELL_WRAPPER_SELECTOR);
    const button = wrapper && wrapper.querySelector('button');
    if (!button || !isShown(button)) return null;
    return button.getAttribute('aria-label') || null;
  }

  function isBellAll(label) {
    return !!label && label.includes(ALL_NOTIFICATIONS_LABEL);
  }

  // Returns a per-tick function that likes on the first "All" reading and on
  // every switch to "All" (e.g. subscribing and then choosing "All").
  function createBellWatcher(videoId) {
    let wasAll = null; // unknown until the bell is shown
    return () => {
      const label = getBellLabel();
      if (label === null) return;
      const isAll = isBellAll(label);
      if (isAll && wasAll !== true) likeCurrentVideo(videoId, 'bell set to "All"');
      wasAll = isAll;
    };
  }

  // ---- Main flow ------------------------------------------------------------

  async function handleVideo(videoId, run) {
    setState(null);
    ytAutoLikeToggle.removeAll();

    const ready = await waitFor(
      () => isPageForVideo(videoId) && findLikeButton() && getChannel(),
      run
    );
    if (run.cancelled) return;
    if (!ready) return log('like button or channel not found for', videoId);

    const channel = getChannel();
    let enabled;
    let settings;
    try {
      [enabled, settings] = await Promise.all([
        ytAutoLikeStorage.isChannelEnabled(channel.id),
        ytAutoLikeStorage.getSettings(),
      ]);
    } catch (e) {
      return log('storage unavailable (extension reloaded?)', e);
    }
    if (run.cancelled) return;

    async function setChannelEnabled(next) {
      const previous = enabled;
      enabled = next;
      toggle.update({ enabled, channelName: channel.name });
      try {
        if (next) await ytAutoLikeStorage.enableChannel(channel.id, channel.name);
        else await ytAutoLikeStorage.disableChannel(channel.id);
        return true;
      } catch (e) {
        enabled = previous;
        toggle.update({ enabled, channelName: channel.name });
        log('could not save channel', channel.id, e);
        return false;
      }
    }

    const toggle = ytAutoLikeToggle.create({
      onToggle: async () => {
        const next = !enabled;
        if ((await setChannelEnabled(next)) && next) {
          likeCurrentVideo(videoId, 'channel turned on');
        }
      },
    });
    toggle.update({ enabled, channelName: channel.name });
    toggle.mount();
    run.channelId = channel.id;
    run.setEnabled = (value) => {
      enabled = value;
      toggle.update({ enabled, channelName: channel.name });
    };

    ytAutoLikeTutorial.maybeShow();

    if (enabled) likeCurrentVideo(videoId, 'channel is on');
    else log('auto-like is off for', channel.id);

    const watchBell = settings.bellAutoLike ? createBellWatcher(videoId) : null;

    // Keep the toggle in place (YouTube re-renders the action row) and, if
    // enabled, watch the bell, until the user leaves this video.
    while (!run.cancelled && getVideoId() === videoId) {
      toggle.mount();
      if (watchBell) watchBell();
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    toggle.remove();
  }

  function onNavigate() {
    // yt-navigate-finish can fire for the page we already handled on load.
    if (location.href === lastHref) return;
    lastHref = location.href;

    if (currentRun) currentRun.cancelled = true;
    currentRun = null;

    const videoId = getVideoId();
    if (!videoId) {
      ytAutoLikeToggle.removeAll();
      ytAutoLikeTutorial.hide(); // left the watch page; show it again next time
      return;
    }
    const run = { cancelled: false };
    currentRun = run;
    handleVideo(videoId, run);
  }

  // Keep the toggle in sync when the list is edited elsewhere (popup, other tab).
  ytAutoLikeStorage.onChannelsChanged(async (channelId) => {
    const run = currentRun;
    if (!run || run.channelId !== channelId || !run.setEnabled) return;
    try {
      run.setEnabled(await ytAutoLikeStorage.isChannelEnabled(channelId));
    } catch (e) { /* extension context gone */ }
  });

  injectStyle();
  document.addEventListener('yt-navigate-finish', onNavigate);
  onNavigate();
})();
