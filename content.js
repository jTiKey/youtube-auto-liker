(async () => {
  'use strict';

  const LIKED_COLOR = '#ffd700';         // video is in the extension's like history
  const TIMEOUT_MS = 15000;              // give up waiting for the page after this
  const POLL_MS = 250;
  const LIVE_SECONDS = 60;               // stands in for "half the video" on live streams

  // "liked" is set on <ytd-watch-metadata> (which survives SPA navigation and
  // re-renders of the like button) while the current video is in the history.
  const STATE_ATTR = 'data-yt-auto-like';
  const STYLE_ID = 'yt-auto-like-style';

  // Bell: on watch pages a separate button; on channel pages the Subscribed
  // button itself is the bell. collaborators.js sets BELL_STATE_ATTR on it.
  const BELL_WRAPPER_SELECTOR = '#notification-preference-button';
  const READ_BELL_EVENT = 'yt-auto-like-read-bell';
  const BELL_STATE_ATTR = 'data-yt-auto-like-bell-state';
  const BELL_ALL_SELECTOR = `button[${BELL_STATE_ATTR}="all"]`;
  // Set on <html> while the bell is the reason auto-like is on (gold ring).
  const BELL_MARK_ATTR = 'data-yt-auto-like-bell';
  const bellReason = () => chrome.i18n.getMessage('bell_reason');
  const CHANNEL_HEADER_SELECTOR =
    'ytd-browse[page-subtype="channels"]:not([hidden]) yt-page-header-view-model';

  const METADATA_SELECTOR = 'ytd-watch-metadata';
  const LIKE_BUTTON_SELECTOR =
    '#menu .ytLikeButtonViewModelHost button, #menu like-button-view-model button';
  const TITLE_SELECTOR = '#title h1, h1.ytd-watch-metadata';
  const CHANNEL_LINK_SELECTOR = '#owner ytd-channel-name a[href], #owner a[href^="/@"], #owner a[href^="/channel/"]';
  // Videos with several channels: see collaborators.js.
  const READ_OWNERS_EVENT = 'yt-auto-like-read-owners';
  const OWNERS_ATTR = 'data-yt-auto-like-owners';
  const READ_CHANNEL_EVENT = 'yt-auto-like-read-channel';
  const CHANNEL_ATTR = 'data-yt-auto-like-channel';
  const READ_PLAYER_EVENT = 'yt-auto-like-read-player';
  const PLAYER_ATTR = 'data-yt-auto-like-player';
  // Shorts: the Short on screen is the one that holds the player. The channel
  // link is taken from the channel bar only: titles can link to other channels.
  const SHORT_SELECTOR = 'ytd-reel-video-renderer-cow, ytd-reel-video-renderer';
  const SHORT_CHANNEL_SELECTOR = 'yt-reel-channel-bar-view-model a[href^="/@"], yt-reel-channel-bar-view-model a[href^="/channel/"]';
  const SHORT_LIKE_BUTTON_SELECTOR = 'like-button-view-model button';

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
      [${STATE_ATTR}] like-button-view-model button svg path {
        transition: fill 1s ease-in-out;
      }
      [${STATE_ATTR}="liked"] like-button-view-model button[aria-pressed="true"] svg path {
        fill: ${LIKED_COLOR} !important;
      }
      /* Gold ring on the bell while it's the reason auto-like is on. */
      html[${BELL_MARK_ATTR}] ${METADATA_SELECTOR} ${BELL_WRAPPER_SELECTOR} button,
      html[${BELL_MARK_ATTR}] ${METADATA_SELECTOR} ${BELL_ALL_SELECTOR},
      html[${BELL_MARK_ATTR}] ${CHANNEL_HEADER_SELECTOR} ${BELL_ALL_SELECTOR} {
        box-shadow: 0 0 0 2px #e0a800 !important;
      }
      html[dark][${BELL_MARK_ATTR}] ${METADATA_SELECTOR} ${BELL_WRAPPER_SELECTOR} button,
      html[dark][${BELL_MARK_ATTR}] ${METADATA_SELECTOR} ${BELL_ALL_SELECTOR},
      html[dark][${BELL_MARK_ATTR}] ${CHANNEL_HEADER_SELECTOR} ${BELL_ALL_SELECTOR} {
        box-shadow: 0 0 0 2px #ffd700 !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  function getVideoId() {
    if (location.pathname !== '/watch') return null;
    return new URLSearchParams(location.search).get('v');
  }

  function getShortId() {
    const match = location.pathname.match(/^\/shorts\/([\w-]+)/);
    return match ? match[1] : null;
  }

  // JSON that collaborators.js writes (synchronously) to an attribute.
  function readJson(event, attribute, getElement) {
    document.dispatchEvent(new Event(event));
    const el = getElement();
    try {
      return JSON.parse(el.getAttribute(attribute));
    } catch (e) {
      return null;
    }
  }

  // { title, author, cid, length, isLive } once the player has this video.
  function getPlayerInfo(videoId) {
    const info = readJson(READ_PLAYER_EVENT, PLAYER_ATTR, () => document.documentElement);
    return info && info.id === videoId ? info : null;
  }

  // "/@handle" from a link. Links have letters like é or あ percent-encoded;
  // channels are saved with the plain ones.
  function pathOf(url) {
    const path = new URL(url, location.origin).pathname.replace(/\/$/, '');
    try {
      return decodeURIComponent(path);
    } catch (e) {
      return path;
    }
  }

  // { cid, picture } of the channel with this path (its permanent ID and the
  // address of its picture), or {}. getElement() is the element
  // collaborators.js describes.
  function getChannelInfo(id, getElement) {
    const info = readJson(READ_CHANNEL_EVENT, CHANNEL_ATTR, getElement);
    return info && pathOf(info.url).toLowerCase() === id.toLowerCase()
      ? { cid: info.cid, picture: info.picture } : {};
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

  // [{ id: "/@handle" or "/channel/UC…", name }] for the current video: one
  // channel, or all collaborators with the video's own channel first. Null
  // while not rendered.
  function getChannels() {
    // Collaborators first: a link from the previous video can linger, hidden.
    const collaborators = getCollaborators();
    if (collaborators.length) return collaborators;
    const channel = getLinkedChannel();
    return channel && [channel];
  }

  function getCollaborators() {
    // Handled synchronously by collaborators.js, which sets the attribute.
    document.dispatchEvent(new Event(READ_OWNERS_EVENT));
    const owner = getMetadata()?.querySelector(`#owner [${OWNERS_ATTR}]`);
    if (!owner) return [];
    try {
      return JSON.parse(owner.getAttribute(OWNERS_ATTR)).map(({ url, name, cid, picture }) => {
        const id = pathOf(url);
        return { id, name: name.trim() || id, cid, picture };
      });
    } catch (e) {
      return [];
    }
  }

  function getLinkedChannel() {
    const metadata = getMetadata();
    const link = metadata && metadata.querySelector(CHANNEL_LINK_SELECTOR);
    if (!link) return null;
    const id = pathOf(link.href);
    if (!id || id === '/') return null;
    const name = (metadata.querySelector('#owner ytd-channel-name')?.innerText || link.innerText || '').trim();
    const info = getChannelInfo(id, () => metadata.querySelector(`#owner [${CHANNEL_ATTR}]`));
    return { id, name: name || id, ...info };
  }

  function setState(state, el = getMetadata()) {
    if (!el) return;
    if (state) el.setAttribute(STATE_ATTR, state);
    else el.removeAttribute(STATE_ATTR);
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

  // ---- When to like ----------------------------------------------------------

  // Adds up how much of the video has been played. Counted in video time, from
  // the player's position, so pauses, ads and skipped parts don't count.
  function createWatchTimer(getPlayer) {
    let position = null;
    let at = 0;
    let watched = 0;
    return {
      watched: () => watched,
      tick() {
        const player = getPlayer();
        const video = player && player.querySelector('video');
        if (!video || player.classList.contains('ad-showing')) {
          position = null;
          return;
        }
        const now = performance.now();
        if (position !== null) {
          const played = video.currentTime - position;
          // More than could have been played since the last tick is a skip.
          const possible = ((now - at) / 1000) * (video.playbackRate || 1) + 0.5;
          if (played > 0 && played <= possible) watched += played;
        }
        position = video.currentTime;
        at = now;
      },
    };
  }

  // Seconds of the video to play before it's liked, for settings.likeAfter.
  function secondsToWatch(likeAfter, { length, isLive }) {
    const value = Number.parseFloat(likeAfter) || 0;
    if (String(likeAfter).endsWith('%')) {
      // A live stream has no length to take a part of.
      return isLive || !length ? LIVE_SECONDS : (length * value) / 100;
    }
    // The end of a video that's shorter than the time is soon enough.
    return length ? Math.min(value, length * 0.9) : value;
  }

  const isPaused = (settings) => settings.pausedUntil > Date.now();

  // Whether the settings allow liking this run's video now. Checked again and
  // again, so it also follows changes made in the popup.
  function mayLikeNow(run) {
    const { settings } = run;
    if (isPaused(settings)) return false;
    if (run.isShort && !settings.likeShorts) return false;
    const minLength = run.isShort ? 0 : settings.minLength;
    const waits = Number.parseFloat(settings.likeAfter) > 0;
    if (!waits && !settings.skipLive && !(minLength > 0)) return true;

    const info = getPlayerInfo(run.videoId);
    if (!info) return false; // the player isn't ready
    if (waits) run.timer.tick();
    if (settings.skipLive && info.isLive) return false;
    if (minLength > 0 && !info.isLive && info.length < minLength) return false;
    return !waits || run.timer.watched() >= secondsToWatch(settings.likeAfter, info);
  }

  // Likes the video as soon as the settings allow it: see likeWhenReady.
  function requestLike(run, reason) {
    if (!run.likeReason) run.likeReason = reason;
    likeWhenReady(run);
  }

  // Called on every tick while the channel is on.
  function likeWhenReady(run) {
    if (!run.likeReason || run.liked) return;
    const button = run.findLikeButton();
    // Liked by the user in the meantime (or before): leave it to them, also if
    // they unlike it again.
    if ((button && button.getAttribute('aria-pressed') === 'true') || mayLikeNow(run)) {
      likeCurrentVideo(run, run.likeReason);
    }
  }

  // Likes the current video and records it in the history. At most once per
  // page visit. Automatic triggers skip videos the extension liked before and
  // the user has since unliked; an explicit action (turning the channel on)
  // likes them again.
  async function likeCurrentVideo(run, reason, { explicit = false } = {}) {
    const { videoId } = run;
    if (run.liked || !run.isCurrent()) return;
    const button = run.findLikeButton();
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
    setState('liked', run.getStateElement());
    button.click();
    log('liked', videoId, `(${reason})`);
    try {
      run.historyEntry = { reason };
      await ytAutoLikeStorage.addLikedVideo(videoId, {
        title: run.getTitle(),
        channelId: run.channel.id,
        channelName: run.channel.name,
        reason,
      });
    } catch (e) {
      log('could not save to history', videoId, e);
    }
  }

  // ---- Bell trigger (settings.bellAutoLike, on by default) -----------------
  // When the channel's notification bell is set to "All", auto-like is turned
  // on for the channel (unless the user turned it off for that channel), and
  // on watch pages the video is liked.


  // YouTube keeps the bell in the DOM for unsubscribed channels and hides it
  // with `visibility: hidden`, so a plain layout check is not enough.
  function isShown(el) {
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    }
    return el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  }

  // The bell button within `scope`, or null while it isn't shown (not
  // subscribed).
  function findBellButton(scope) {
    if (!scope) return null;
    const wrapped = scope.querySelector(`${BELL_WRAPPER_SELECTOR} button`);
    const candidates = wrapped ? [wrapped] : [...scope.querySelectorAll(`button[${BELL_STATE_ATTR}]`)];
    return candidates.find(isShown) || null;
  }

  // "all", "other", or null while the bell isn't shown or can't be read.
  function getBellState(scope) {
    // Handled synchronously by collaborators.js, which sets the attribute.
    document.dispatchEvent(new Event(READ_BELL_EVENT));
    const button = findBellButton(scope);
    return (button && button.getAttribute(BELL_STATE_ATTR)) || null;
  }

  // Shows (gold ring + tooltip) or hides that the bell in `scope` is why
  // auto-like is on.
  let titledBell = null;
  function showBellReason(scope, on) {
    document.documentElement.toggleAttribute(BELL_MARK_ATTR, on);
    const button = on ? findBellButton(scope) : null;
    if (titledBell && titledBell !== button) {
      if (titledBell.title === bellReason()) titledBell.removeAttribute('title');
      titledBell = null;
    }
    if (button && button.title !== bellReason()) {
      button.title = bellReason();
      titledBell = button;
    }
  }

  // The bell is the reason: the setting is on, the bell turned the channel on,
  // and it's still set to "All".
  const bellIsReason = (run, enabled, source, scope) =>
    run.settings.bellAutoLike && enabled && source === 'bell' && getBellState(scope) === 'all';

  // Returns a per-tick function that calls onAll(switched) on the first "All"
  // reading and on every switch to "All". switched is true when the user just
  // changed the bell to "All" on this page.
  function createBellWatcher(getState, onAll) {
    let wasAll = null; // unknown until the bell is shown
    let busy = false; // onAll is async; don't run it twice at once
    return () => {
      if (busy) return;
      const state = getState();
      if (state === null) return;
      const isAll = state === 'all';
      if (isAll && wasAll !== true) {
        const switched = wasAll === false;
        busy = true;
        Promise.resolve()
          .then(() => onAll(switched))
          .catch((e) => log('bell handling failed', e))
          .finally(() => { busy = false; });
      }
      wasAll = isAll;
    };
  }

  // Whether the bell may turn auto-like on for a channel: always when the user
  // just switched the bell to "All", otherwise unless they turned auto-like off
  // for that channel themselves.
  async function bellMayEnable({ id, cid }, switched) {
    if (switched) return true;
    try {
      return !(await ytAutoLikeStorage.isBellOptedOut(id, cid));
    } catch (e) {
      return false;
    }
  }

  // ---- Main flow ------------------------------------------------------------

  async function handleVideo(videoId, run) {
    setState(null);
    ytAutoLikeToggle.removeAll();

    const ready = await waitFor(
      () => isPageForVideo(videoId) && findLikeButton() && getChannels(),
      run
    );
    if (run.cancelled) return;
    if (!ready) return log('like button or channel not found for', videoId);

    const channels = getChannels();
    Object.assign(run, {
      videoId,
      findLikeButton,
      getTitle,
      getStateElement: getMetadata,
      isCurrent: () => getVideoId() === videoId,
      timer: createWatchTimer(() => document.getElementById('movie_player')),
    });
    let entries;
    try {
      [entries, run.settings, run.historyEntry] = await Promise.all([
        Promise.all(channels.map(({ id, cid }) => ytAutoLikeStorage.getChannel(id, cid))),
        ytAutoLikeStorage.getSettings(),
        ytAutoLikeStorage.getLikedVideo(videoId),
      ]);
    } catch (e) {
      return log('storage unavailable (extension reloaded?)', e);
    }
    if (run.cancelled) return;
    // On a collaboration, any channel that's on counts, and the heart controls
    // that one; if none is on, it controls the video's own channel.
    const index = Math.max(0, entries.findIndex(Boolean));
    const channel = channels[index];
    const entry = entries[index];
    run.channel = channel;
    let enabled = !!entry;
    let source = entry ? entry.source : undefined; // "bell" if the bell turned it on

    // Gold for any video the extension liked before, on every visit.
    if (run.historyEntry) setState('liked');

    // options: { source: "bell" } when the bell turns it on, { optOut: true }
    // when the user turns it off.
    async function setChannelEnabled(next, options = {}) {
      const previous = enabled;
      const previousSource = source;
      enabled = next;
      source = next ? options.source : undefined;
      toggle.update({ enabled, channelName: channel.name });
      try {
        const { cid } = channel;
        if (next) await ytAutoLikeStorage.enableChannel(channel.id, channel.name, { ...options, cid });
        else await ytAutoLikeStorage.disableChannel(channel.id, { ...options, cid });
        if (next) ytAutoLikeStorage.savePicture(channel.id, channel.picture); // for the popup
        return true;
      } catch (e) {
        enabled = previous;
        source = previousSource;
        toggle.update({ enabled, channelName: channel.name });
        log('could not save channel', channel.id, e);
        return false;
      }
    }

    const toggle = ytAutoLikeToggle.create({
      onToggle: async () => {
        const next = !enabled;
        if ((await setChannelEnabled(next, next ? {} : { optOut: true })) && next) {
          likeCurrentVideo(run, 'channel turned on', { explicit: true });
        }
      },
    });
    toggle.update({ enabled, channelName: channel.name });
    toggle.mount();
    run.channelId = channel.id;
    run.setEnabled = (value, newSource) => {
      enabled = value;
      source = newSource;
      toggle.update({ enabled, channelName: channel.name });
    };

    ytAutoLikeTutorial.maybeShow();

    if (enabled) ytAutoLikeStorage.savePicture(channel.id, channel.picture); // new, or changed
    if (enabled) requestLike(run, 'channel is on');
    else log('auto-like is off for', channel.id);

    // A bell on a collaboration doesn't say which channel it belongs to, so
    // it's ignored there.
    const useBell = channels.length === 1;
    const watchBell = createBellWatcher(() => getBellState(getMetadata()), async (switched) => {
      if (run.cancelled) return;
      if (!enabled) {
        if (!(await bellMayEnable(channel, switched))) {
          return log('bell is on "All", but auto-like was turned off for', channel.id);
        }
        if (run.cancelled || !(await setChannelEnabled(true, { source: 'bell' }))) return;
        log('bell is on "All": auto-like turned on for', channel.id);
      }
      if (switched) likeCurrentVideo(run, 'bell set to "All"', { explicit: true });
      else requestLike(run, 'bell set to "All"');
    });

    // Keep the toggle in place (YouTube re-renders the action row) and, if
    // enabled, watch the bell, until the user leaves this video.
    while (!run.cancelled && getVideoId() === videoId) {
      toggle.mount();
      if (enabled) likeWhenReady(run);
      if (useBell && run.settings.bellAutoLike && !isPaused(run.settings)) watchBell();
      showBellReason(getMetadata(), useBell && bellIsReason(run, enabled, source, getMetadata()));
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    toggle.remove();
    if (!run.cancelled) showBellReason(null, false);
  }

  // ---- Shorts ---------------------------------------------------------------
  // There is no heart on Shorts: channels are turned on elsewhere.

  function getShortElement() {
    const player = document.getElementById('shorts-player');
    return player && player.closest(SHORT_SELECTOR);
  }

  // { id, name, cid } of the Short's channel, once everything on screen
  // belongs to it.
  function getShortChannel(videoId) {
    const info = getPlayerInfo(videoId);
    if (info && info.buttonId && info.buttonId !== videoId) return null;
    const short = info && getShortElement();
    const link = short && short.querySelector(SHORT_LIKE_BUTTON_SELECTOR) && short.querySelector(SHORT_CHANNEL_SELECTOR);
    if (!link) return null;
    const match = pathOf(link.href).match(CHANNEL_PATH_RE);
    return match && { id: `/${match[1]}`, name: info.author || match[1], cid: info.cid || undefined };
  }

  async function handleShort(videoId, run) {
    setState(null, getShortElement()); // YouTube reuses the element

    // The same channel twice in a row, in case the player is ahead of the page.
    let previous = null;
    const channel = await waitFor(() => {
      const current = getShortChannel(videoId);
      const settled = current && previous === current.id;
      previous = current && current.id;
      return settled ? current : null;
    }, run);
    if (run.cancelled) return;
    if (!channel) return log('like button or channel not found for the Short', videoId);

    Object.assign(run, {
      videoId,
      channel,
      isShort: true,
      findLikeButton: () => getShortElement()?.querySelector(SHORT_LIKE_BUTTON_SELECTOR),
      getTitle: () => getPlayerInfo(videoId)?.title || document.title.replace(/ - YouTube$/, ''),
      getStateElement: getShortElement,
      isCurrent: () => getShortId() === videoId,
      timer: createWatchTimer(() => document.getElementById('shorts-player')),
    });
    let enabled;
    try {
      const [entry, settings, historyEntry] = await Promise.all([
        // The ID and the link come from different places here, so don't save it.
        ytAutoLikeStorage.getChannel(channel.id, channel.cid, { learn: false }),
        ytAutoLikeStorage.getSettings(),
        ytAutoLikeStorage.getLikedVideo(videoId),
      ]);
      enabled = !!entry;
      Object.assign(run, { settings, historyEntry });
    } catch (e) {
      return log('storage unavailable (extension reloaded?)', e);
    }
    if (run.cancelled) return;
    run.channelId = channel.id;
    run.setEnabled = (value) => { enabled = value; };
    if (run.historyEntry) setState('liked', getShortElement());

    run.likeReason = 'channel is on';
    while (!run.cancelled && run.isCurrent()) {
      if (enabled) likeWhenReady(run);
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
  }

  // ---- Channel page ---------------------------------------------------------

  // "/@handle", "/channel/UC…", "/c/name" or "/user/name" for channel pages
  // (including their tabs, e.g. /@handle/videos); otherwise null.
  const CHANNEL_PATH_RE = /^\/(@[^/]+|(?:channel|c|user)\/[^/]+)(?:\/|$)/;
  function getChannelPath() {
    const match = location.pathname.match(CHANNEL_PATH_RE);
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
    const info = getChannelInfo(`/${handle}`, () => header.closest(`[${CHANNEL_ATTR}]`));
    return { id: `/${handle}`, name: name || handle, ...info };
  }

  async function handleChannel(channelPath, run) {
    ytAutoLikeToggle.removeAllChannelButtons();

    const channel = await waitFor(() => getHeaderChannel(channelPath), run);
    if (run.cancelled) return;
    if (!channel) return log('channel header not found for', channelPath);
    run.channel = channel;

    let enabled;
    let source;
    try {
      const entry = await ytAutoLikeStorage.getChannel(channel.id, channel.cid);
      enabled = !!entry;
      source = entry && entry.source;
    } catch (e) {
      return log('storage unavailable (extension reloaded?)', e);
    }
    if (run.cancelled) return;

    async function setChannelEnabled(next, options = {}) {
      const previousSource = source;
      enabled = next;
      source = next ? options.source : undefined;
      button.update({ enabled, channelName: channel.name });
      try {
        const { cid } = channel;
        if (next) await ytAutoLikeStorage.enableChannel(channel.id, channel.name, { ...options, cid });
        else await ytAutoLikeStorage.disableChannel(channel.id, { ...options, cid });
        if (next) ytAutoLikeStorage.savePicture(channel.id, channel.picture); // for the popup
        log(next ? 'auto-like on for' : 'auto-like off for', channel.id);
        return true;
      } catch (e) {
        enabled = !next;
        source = previousSource;
        button.update({ enabled, channelName: channel.name });
        log('could not save channel', channel.id, e);
        return false;
      }
    }

    if (enabled) ytAutoLikeStorage.savePicture(channel.id, channel.picture); // new, or changed

    const button = ytAutoLikeToggle.createChannelButton({
      onToggle: () => setChannelEnabled(!enabled, enabled ? { optOut: true } : {}),
    });
    button.update({ enabled, channelName: channel.name });
    run.channelId = channel.id;
    run.setEnabled = (value, newSource) => {
      enabled = value;
      source = newSource;
      button.update({ enabled, channelName: channel.name });
    };

    try {
      run.settings = await ytAutoLikeStorage.getSettings();
    } catch (e) {
      return log('storage unavailable (extension reloaded?)', e);
    }
    const watchBell = createBellWatcher(() => getBellState(document.querySelector(CHANNEL_HEADER_SELECTOR)),
      async (switched) => {
        if (run.cancelled || enabled) return;
        if (!(await bellMayEnable(channel, switched))) {
          return log('bell is on "All", but auto-like was turned off for', channel.id);
        }
        if (!run.cancelled) await setChannelEnabled(true, { source: 'bell' });
      });

    // Keep the button next to Subscribe (YouTube re-renders the header) and
    // watch the bell, until the user leaves this channel.
    while (!run.cancelled && getChannelPath() === channelPath) {
      button.mount();
      if (run.settings.bellAutoLike && !isPaused(run.settings)) watchBell();
      const header = document.querySelector(CHANNEL_HEADER_SELECTOR);
      showBellReason(header, bellIsReason(run, enabled, source, header));
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
    }
    button.remove();
    if (!run.cancelled) showBellReason(null, false);
  }

  // ---- Navigation -----------------------------------------------------------

  function onNavigate() {
    // yt-navigate-finish can fire for the page we already handled on load.
    if (location.href === lastHref) return;
    lastHref = location.href;

    if (currentRun) currentRun.cancelled = true;
    currentRun = null;
    showBellReason(null, false);

    const videoId = getVideoId();
    const shortId = getShortId();
    const channelPath = getChannelPath();
    if (!videoId) {
      ytAutoLikeToggle.removeAll();
      ytAutoLikeTutorial.hide(); // left the watch page; show it again next time
    }
    if (!channelPath) ytAutoLikeToggle.removeAllChannelButtons();
    if (!videoId && !shortId && !channelPath) return;

    const run = { cancelled: false };
    currentRun = run;
    if (videoId) handleVideo(videoId, run);
    else if (shortId) handleShort(shortId, run);
    else handleChannel(channelPath, run);
  }

  // Keep the toggle in sync when the list is edited elsewhere (popup, other tab).
  ytAutoLikeStorage.onChannelsChanged(async (channelId) => {
    const run = currentRun;
    if (!run || run.channelId !== channelId || !run.setEnabled) return;
    try {
      const entry = await ytAutoLikeStorage.getChannel(channelId, run.channel && run.channel.cid, { learn: false });
      run.setEnabled(!!entry, entry ? entry.source : undefined);
    } catch (e) { /* extension context gone */ }
  });

  // Follow settings changed in the popup while on this page.
  ytAutoLikeStorage.onSettingsChanged((settings) => {
    if (currentRun && currentRun.settings) currentRun.settings = settings;
  });

  await ytAutoLikeI18n.load();
  injectStyle();
  document.addEventListener('yt-navigate-finish', onNavigate);
  onNavigate();
})();
