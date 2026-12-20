(() => {
  'use strict';

  const LIKED_COLOR = '#ffd700';         // video is in the extension's like history
  const TIMEOUT_MS = 15000;              // give up waiting for the page after this
  const POLL_MS = 250;

  // "liked" is set on <ytd-watch-metadata> (which survives SPA navigation and
  // re-renders of the like button) while the current video is in the history.
  const STATE_ATTR = 'data-yt-auto-like';
  const STYLE_ID = 'yt-auto-like-style';

  const METADATA_SELECTOR = 'ytd-watch-metadata';
  const LIKE_BUTTON_SELECTOR =
    '#menu .ytLikeButtonViewModelHost button, #menu like-button-view-model button';
  const TITLE_SELECTOR = '#title h1, h1.ytd-watch-metadata';
  const CHANNEL_LINK_SELECTOR = '#owner ytd-channel-name a[href], #owner a[href^="/@"], #owner a[href^="/channel/"]';

  const log = (...args) => console.debug('[yt-auto-like]', ...args);

  let currentRun = null;
  let lastHref = null;

  function injectStyle() {
    if (document.getElementById(STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = STYLE_ID;
    // Gold only while the button is pressed, so un-liking restores the default
    // look. Videos the user liked themselves keep YouTube's normal look.
    // !important beats inline fills set by animated icons.
    style.textContent = `
      ${METADATA_SELECTOR}[${STATE_ATTR}] like-button-view-model button svg path {
        transition: fill 1s ease-in-out;
      }
      ${METADATA_SELECTOR}[${STATE_ATTR}="liked"] like-button-view-model button[aria-pressed="true"] svg path {
        fill: ${LIKED_COLOR} !important;
      }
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

  function getTitle() {
    const metadata = getMetadata();
    const title = metadata && metadata.querySelector(TITLE_SELECTOR);
    return (title?.innerText || document.title.replace(/ - YouTube$/, '')).trim();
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

  // Likes the current video and records it in the history. At most once per
  // page visit. Automatic triggers skip videos the extension liked before and
  // the user has since unliked; an explicit action (turning the channel on)
  // likes them again.
  async function likeCurrentVideo(run, reason, { explicit = false } = {}) {
    const { videoId } = run;
    if (run.liked || getVideoId() !== videoId) return;
    const button = findLikeButton();
    if (!button) return log('like button not found for', videoId);
    if (button.getAttribute('aria-pressed') === 'true') {
      // Already liked: by the user (normal look) or by us earlier (gold, set
      // from the history when the page loaded).
      run.liked = true;
      return log('already liked', videoId, `(${reason})`);
    }
    if (run.historyEntry && !explicit) {
      run.liked = true;
      return log('was auto-liked before and unliked since; leaving it', videoId);
    }
    run.liked = true;
    setState('liked');
    button.click();
    log('liked', videoId, `(${reason})`);
    try {
      run.historyEntry = { reason };
      await ytAutoLikeStorage.addLikedVideo(videoId, {
        title: getTitle(),
        channelId: run.channel.id,
        channelName: run.channel.name,
        reason,
      });
    } catch (e) {
      log('could not save to history', videoId, e);
    }
  }

  // ---- Bell trigger (settings.bellAutoLike, on by default) -----------------
  // Likes when the channel's notification bell is set to "All".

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
  function createBellWatcher(run) {
    let wasAll = null; // unknown until the bell is shown
    return () => {
      const label = getBellLabel();
      if (label === null) return;
      const isAll = isBellAll(label);
      if (isAll && wasAll !== true) likeCurrentVideo(run, 'bell set to "All"');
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
    run.videoId = videoId;
    run.channel = channel;
    let enabled;
    let settings;
    try {
      [enabled, settings, run.historyEntry] = await Promise.all([
        ytAutoLikeStorage.isChannelEnabled(channel.id),
        ytAutoLikeStorage.getSettings(),
        ytAutoLikeStorage.getLikedVideo(videoId),
      ]);
    } catch (e) {
      return log('storage unavailable (extension reloaded?)', e);
    }
    if (run.cancelled) return;

    // Gold for any video the extension liked before, on every visit.
    if (run.historyEntry) setState('liked');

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
          likeCurrentVideo(run, 'channel turned on', { explicit: true });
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

    if (enabled) likeCurrentVideo(run, 'channel is on');
    else log('auto-like is off for', channel.id);

    // Changed from the popup while on this video: see onSettingsChanged below.
    run.bellAutoLike = settings.bellAutoLike;
    const watchBell = createBellWatcher(run);

    // Keep the toggle in place (YouTube re-renders the action row) and, if
    // enabled, watch the bell, until the user leaves this video.
    while (!run.cancelled && getVideoId() === videoId) {
      toggle.mount();
      if (run.bellAutoLike) watchBell();
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    toggle.remove();
  }

  // ---- Channel page ---------------------------------------------------------

  const CHANNEL_HEADER_SELECTOR =
    'ytd-browse[page-subtype="channels"]:not([hidden]) yt-page-header-view-model';

  // "/@handle", "/channel/UC…", "/c/name" or "/user/name" for channel pages
  // (including their tabs, e.g. /@handle/videos); otherwise null.
  function getChannelPath() {
    const match = location.pathname.match(/^\/(@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/|$)/);
    return match ? `/${decodeURIComponent(match[1])}` : null;
  }

  // { id: "/@handle", name } from the channel header. When the URL has a
  // handle, waits until the header shows that same handle, so a header left
  // over from the previous channel is never used.
  function getHeaderChannel(channelPath) {
    const header = document.querySelector(CHANNEL_HEADER_SELECTOR);
    if (!header) return null;
    const handleEl = [...header.querySelectorAll('yt-content-metadata-view-model span')]
      .find((el) => !el.children.length && /^@\S+$/.test(el.textContent.trim()));
    const handle = handleEl && handleEl.textContent.trim();
    if (!handle) return null;
    if (channelPath.startsWith('/@') && channelPath.slice(1).toLowerCase() !== handle.toLowerCase()) {
      return null;
    }
    const name = (header.querySelector('h1, yt-dynamic-text-view-model')?.innerText || '').trim();
    return { id: `/${handle}`, name: name || handle };
  }

  async function handleChannel(channelPath, run) {
    ytAutoLikeToggle.removeAllChannelButtons();

    const channel = await waitFor(() => getHeaderChannel(channelPath), run);
    if (run.cancelled) return;
    if (!channel) return log('channel header not found for', channelPath);

    let enabled;
    try {
      enabled = await ytAutoLikeStorage.isChannelEnabled(channel.id);
    } catch (e) {
      return log('storage unavailable (extension reloaded?)', e);
    }
    if (run.cancelled) return;

    const button = ytAutoLikeToggle.createChannelButton({
      onToggle: async () => {
        const next = !enabled;
        enabled = next;
        button.update({ enabled, channelName: channel.name });
        try {
          if (next) await ytAutoLikeStorage.enableChannel(channel.id, channel.name);
          else await ytAutoLikeStorage.disableChannel(channel.id);
          log(next ? 'auto-like on for' : 'auto-like off for', channel.id);
        } catch (e) {
          enabled = !next;
          button.update({ enabled, channelName: channel.name });
          log('could not save channel', channel.id, e);
        }
      },
    });
    button.update({ enabled, channelName: channel.name });
    run.channelId = channel.id;
    run.setEnabled = (value) => {
      enabled = value;
      button.update({ enabled, channelName: channel.name });
    };

    // Keep the button next to Subscribe (YouTube re-renders the header) until
    // the user leaves this channel.
    while (!run.cancelled && getChannelPath() === channelPath) {
      button.mount();
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    button.remove();
  }

  // ---- Navigation -----------------------------------------------------------

  function onNavigate() {
    // yt-navigate-finish can fire for the page we already handled on load.
    if (location.href === lastHref) return;
    lastHref = location.href;

    if (currentRun) currentRun.cancelled = true;
    currentRun = null;

    const videoId = getVideoId();
    const channelPath = getChannelPath();
    if (!videoId) {
      ytAutoLikeToggle.removeAll();
      ytAutoLikeTutorial.hide(); // left the watch page; show it again next time
    }
    if (!channelPath) ytAutoLikeToggle.removeAllChannelButtons();
    if (!videoId && !channelPath) return;

    const run = { cancelled: false };
    currentRun = run;
    if (videoId) handleVideo(videoId, run);
    else handleChannel(channelPath, run);
  }

  // Keep the toggle in sync when the list is edited elsewhere (popup, other tab).
  ytAutoLikeStorage.onChannelsChanged(async (channelId) => {
    const run = currentRun;
    if (!run || run.channelId !== channelId || !run.setEnabled) return;
    try {
      run.setEnabled(await ytAutoLikeStorage.isChannelEnabled(channelId));
    } catch (e) { /* extension context gone */ }
  });

  // Follow the bell setting when it's switched in the popup.
  ytAutoLikeStorage.onSettingsChanged((settings) => {
    if (currentRun) currentRun.bellAutoLike = settings.bellAutoLike;
  });

  injectStyle();
  document.addEventListener('yt-navigate-finish', onNavigate);
  onNavigate();
})();
