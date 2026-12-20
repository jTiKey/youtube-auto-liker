// Auto-like segment attached to YouTube's like/dislike pill:
//   ( ♥ | 👍 8.8K | 👎 )
// - The heart segment toggles auto-like for the current channel.
// - When the channel is on, the heart fills gold and a gold ring surrounds
//   the whole pill.
// The segment is a sibling of YouTube's pill (not inserted inside it, since
// YouTube re-renders that component); CSS squares the pill's left corners so
// both read as one control.
// Loaded before content.js; exposes ytAutoLikeToggle.create(...).
const ytAutoLikeToggle = (() => {
  'use strict';

  const HOST_TAG = 'yt-auto-like-toggle';
  const FUSED_ATTR = 'data-yt-auto-like-fused';
  const GLOBAL_STYLE_ID = 'yt-auto-like-toggle-style';
  const SEGMENT_WIDTH = 44; // px, our segment's width (see button CSS)
  const WIDTH_VAR = '--yt-auto-like-width'; // segment + pill width, set on <ytd-watch-metadata>
  const PILL_SELECTOR =
    'ytd-watch-metadata #top-level-buttons-computed segmented-like-dislike-button-view-model';

  // Plump heart with a play triangle inside: big round lobes and sides that
  // bulge outward to a soft point.
  // Off: heart outline with a solid triangle. On: solid heart, triangle cut out.
  const HEART = 'M12 21C12 21 1.75 15.1 1.75 8.6 1.75 5.5 4.1 3.25 7 3.25c2.1 0 3.9 1.15 5 2.9 ' +
    '1.1-1.75 2.9-2.9 5-2.9 2.9 0 5.25 2.25 5.25 5.35C22.25 15.1 12 21 12 21z';
  const PLAY = 'M9.9 8.5v5.6l4.9-2.8z';
  const HEART_ICON = `
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      <g class="icon-off">
        <path d="${HEART}" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/>
        <path d="${PLAY}" stroke="currentColor" stroke-width=".6" stroke-linejoin="round"/>
      </g>
      <path class="icon-on" fill-rule="evenodd" d="${HEART}${PLAY}"/>
    </svg>`;

  // Squares the left corners of YouTube's pill (button, touch-feedback layers
  // and the rim-light overlay) while our segment is attached.
  const GLOBAL_CSS = `
    ytd-watch-metadata[${FUSED_ATTR}] segmented-like-dislike-button-view-model like-button-view-model button,
    ytd-watch-metadata[${FUSED_ATTR}] segmented-like-dislike-button-view-model like-button-view-model button yt-touch-feedback-shape,
    ytd-watch-metadata[${FUSED_ATTR}] segmented-like-dislike-button-view-model like-button-view-model button yt-touch-feedback-shape > div,
    ytd-watch-metadata[${FUSED_ATTR}] segmented-like-dislike-button-view-model yt-light-shape,
    ytd-watch-metadata[${FUSED_ATTR}] segmented-like-dislike-button-view-model yt-light-shape > * {
      border-top-left-radius: 0 !important;
      border-bottom-left-radius: 0 !important;
    }
    /* Return YouTube Dislike draws its ratio bar at left: 0 of the button row,
       sized (inline) to the like/dislike pill. Stretch it under our segment
       too, so it spans the whole control like the gold ring. */
    ytd-watch-metadata[${FUSED_ATTR}] #top-level-buttons-computed > .ryd-tooltip {
      left: 0 !important;
      width: var(${WIDTH_VAR}, auto) !important;
    }
  `;

  const CSS = `
    /* Colours match YouTube's tonal buttons; YouTube marks dark mode with a
       "dark" attribute on <html>. */
    :host {
      position: relative; z-index: 1; display: inline-flex; flex: none; margin: 0;
      --fg: #0f0f0f; --bg: rgba(0, 0, 0, .05); --bg-hover: rgba(0, 0, 0, .1);
      --divider: rgba(0, 0, 0, .1); --focus: #065fd4;
      --gold: #e0a800; /* deeper gold: #ffd700 is too faint on light grey */
    }
    :host-context(html[dark]) {
      --fg: #f1f1f1; --bg: rgba(255, 255, 255, .1); --bg-hover: rgba(255, 255, 255, .2);
      --divider: rgba(255, 255, 255, .2); --focus: #3ea6ff;
      --gold: #ffd700;
    }
    button {
      position: relative; display: inline-flex; align-items: center; justify-content: center;
      width: ${SEGMENT_WIDTH}px; height: 40px; padding: 0 0 0 4px; border: 0;
      border-radius: 20px 0 0 20px;
      cursor: pointer; font: inherit; color: var(--fg); background: var(--bg);
      transition: background-color .2s ease, color .2s ease;
    }
    button::after { /* divider, like YouTube's between 👍 and 👎 */
      content: ""; position: absolute; right: 0; top: 6px; bottom: 6px; width: 1px;
      background: var(--divider);
    }
    button:hover { background: var(--bg-hover); }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    svg { fill: currentColor; transition: transform .15s ease; }
    button:active svg { transform: scale(.85); }
    .icon-on { display: none; }
    button[aria-pressed="true"] { color: var(--gold); }
    button[aria-pressed="true"] .icon-off { display: none; }
    button[aria-pressed="true"] .icon-on { display: inline; }
    button[aria-pressed="true"] svg { animation: pop .3s ease; }
    @keyframes pop { 50% { transform: scale(1.2); } }
    button[disabled] { opacity: .5; cursor: default; }

    /* Gold ring around segment + YouTube's pill while the channel is on. */
    .ring {
      position: absolute; left: 0; top: 0; height: 40px; width: 0;
      border-radius: 20px; pointer-events: none;
      box-shadow: 0 0 0 2px var(--gold);
      opacity: 0; transition: opacity .25s ease, width .15s ease;
    }
    .ring.on { opacity: 1; }
  `;

  function injectGlobalStyle() {
    if (document.getElementById(GLOBAL_STYLE_ID)) return;
    const style = document.createElement('style');
    style.id = GLOBAL_STYLE_ID;
    style.textContent = GLOBAL_CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function getMetadata() {
    return document.querySelector('ytd-watch-metadata');
  }

  // onToggle(): heart segment clicked.
  function create({ onToggle }) {
    injectGlobalStyle();

    const host = document.createElement(HOST_TAG);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>${CSS}</style>
      <div class="ring"></div>
      <button type="button" aria-pressed="false" disabled>${HEART_ICON}</button>`;
    const button = root.querySelector('button');
    const ring = root.querySelector('.ring');

    button.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!button.disabled) onToggle();
    });

    // Sizes the ring to YouTube's pill, which changes width with the like
    // count and is re-rendered by YouTube.
    function layout() {
      const pill = document.querySelector(PILL_SELECTOR);
      if (!pill) return;
      const width = `${Math.round(pill.getBoundingClientRect().right - host.getBoundingClientRect().left)}px`;
      ring.style.width = width;
      const metadata = getMetadata();
      if (metadata && metadata.style.getPropertyValue(WIDTH_VAR) !== width) {
        metadata.style.setProperty(WIDTH_VAR, width);
      }
    }

    return {
      element: host,

      // Attaches the segment to the left of YouTube's pill. YouTube re-renders
      // the action row on navigation, so this is called repeatedly; returns
      // false while the pill isn't there.
      mount() {
        const pill = document.querySelector(PILL_SELECTOR);
        if (!pill) return false;
        if (pill.previousElementSibling !== host) pill.before(host);
        const metadata = getMetadata();
        if (metadata && !metadata.hasAttribute(FUSED_ATTR)) metadata.setAttribute(FUSED_ATTR, '');
        layout();
        return true;
      },

      update({ enabled, channelName }) {
        const name = channelName || 'this channel';
        const text = enabled
          ? `Auto-like is on for ${name}. Click to turn off.`
          : `Auto-like videos from ${name}`;
        button.disabled = false;
        button.setAttribute('aria-pressed', String(enabled));
        button.setAttribute('aria-label', text);
        button.title = text;
        ring.classList.toggle('on', enabled);
      },

      remove() {
        host.remove();
        const metadata = getMetadata();
        if (metadata && !document.querySelector(HOST_TAG)) {
          metadata.removeAttribute(FUSED_ATTR);
          metadata.style.removeProperty(WIDTH_VAR);
        }
      },
    };
  }

  // Removes any segment left over from a previous page.
  function removeAll() {
    document.querySelectorAll(HOST_TAG).forEach((el) => el.remove());
    const metadata = getMetadata();
    if (metadata) {
      metadata.removeAttribute(FUSED_ATTR);
      metadata.style.removeProperty(WIDTH_VAR);
    }
  }

  return { create, removeAll };
})();
