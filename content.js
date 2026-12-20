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
  const BELL_WRAPPER_SELECTOR = '#notification-preference-button';
  const ALL_NOTIFICATIONS_LABEL = 'Current setting is all notifications';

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
  // the watch page has actually switched to the requested video.
  function isPageForVideo(videoId) {
    const flexy = document.querySelector('ytd-watch-flexy');
    if (!flexy) return false;
    const renderedId = flexy.getAttribute('video-id');
    return !renderedId || renderedId === videoId;
  }

  // YouTube keeps the bell in the DOM for unsubscribed channels and hides it
  // with `visibility: hidden`, so a plain layout check is not enough.
  function isShown(el) {
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ visibilityProperty: true, opacityProperty: true });
    }
    return el.getClientRects().length > 0 && getComputedStyle(el).visibility === 'visible';
  }

  function getMetadata() {
    return document.querySelector(METADATA_SELECTOR);
  }

  function findLikeButton() {
    const metadata = getMetadata();
    return metadata && metadata.querySelector(LIKE_BUTTON_SELECTOR);
  }

  function getBellLabel() {
    const metadata = getMetadata();
    const wrapper = metadata && metadata.querySelector(BELL_WRAPPER_SELECTOR);
    const button = wrapper && wrapper.querySelector('button');
    if (!button || !isShown(button)) return null;
    return button.getAttribute('aria-label') || '';
  }

  function setState(state) {
    const metadata = getMetadata();
    if (!metadata) return;
    if (state) metadata.setAttribute(STATE_ATTR, state);
    else metadata.removeAttribute(STATE_ATTR);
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

  function isBellAll(label) {
    return !!label && label.includes(ALL_NOTIFICATIONS_LABEL);
  }

  function likeCurrentVideo(videoId) {
    if (getVideoId() !== videoId) return;
    const button = findLikeButton();
    if (!button) return log('like button not found for', videoId);
    if (button.getAttribute('aria-pressed') === 'true') {
      setState('already');
      log('already liked', videoId);
    } else {
      setState('liked');
      button.click();
      log('liked', videoId);
    }
  }

  async function handleVideo(videoId, run) {
    setState(null);

    const likeButton = await waitFor(
      () => isPageForVideo(videoId) && findLikeButton(),
      run
    );
    if (run.cancelled) return;
    if (!likeButton) return log('like button not found for', videoId);

    ytAutoLikeTutorial.maybeShow();

    // Initial check: like right away if the bell is already set to "All".
    const label = await waitFor(getBellLabel, run);
    if (run.cancelled) return;
    if (!label) {
      log('notification bell not shown (not subscribed?)', videoId);
    } else if (isBellAll(label)) {
      likeCurrentVideo(videoId);
    } else {
      log('bell is not set to "All":', label);
    }

    // Keep watching: if the user switches the bell to "All" while on this
    // video (including subscribing and then choosing "All"), like it too.
    let wasAll = isBellAll(label);
    while (!run.cancelled && getVideoId() === videoId) {
      await new Promise((resolve) => setTimeout(resolve, POLL_MS));
      if (run.cancelled || getVideoId() !== videoId) return;
      const isAll = isBellAll(getBellLabel());
      if (isAll && !wasAll) {
        log('bell switched to "All"');
        likeCurrentVideo(videoId);
      }
      wasAll = isAll;
    }
  }

  function onNavigate() {
    // yt-navigate-finish can fire for the page we already handled on load.
    if (location.href === lastHref) return;
    lastHref = location.href;

    if (currentRun) currentRun.cancelled = true;
    currentRun = null;

    const videoId = getVideoId();
    if (!videoId) {
      ytAutoLikeTutorial.hide(); // left the watch page; show it again next time
      return;
    }
    const run = { cancelled: false };
    currentRun = run;
    handleVideo(videoId, run);
  }

  injectStyle();
  document.addEventListener('yt-navigate-finish', onNavigate);
  onNavigate();
})();
