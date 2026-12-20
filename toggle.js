// Per-channel auto-like toggle, rendered next to the like/dislike buttons.
// Loaded before content.js; exposes ytAutoLikeToggle.create(onClick).
const ytAutoLikeToggle = (() => {
  'use strict';

  const HOST_TAG = 'yt-auto-like-toggle';
  const ANCHOR_SELECTOR =
    'ytd-watch-metadata #top-level-buttons-computed segmented-like-dislike-button-view-model';

  // Thumbs-up with a lightning bolt badge ("auto" like).
  const ICON = `
    <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" focusable="false">
      <path d="M2 21h3V10H2v11zm19.5-9.2c0-1-.8-1.8-1.8-1.8h-5.2l.8-3.9v-.3c0-.4-.2-.7-.4-1L13.9 4
        8.3 9.6c-.3.3-.5.8-.5 1.3V19c0 1 .8 2 1.8 2H17c.7 0 1.4-.5 1.7-1.1l2.7-6.3c.1-.2.1-.4.1-.6v-1.2z"/>
      <path class="bolt" d="M19.6 0.6v4.1h1.6V8l3-5.1h-1.8L24 .6z"/>
    </svg>`;

  const CSS = `
    /* Theme colours match YouTube's tonal buttons. YouTube marks dark mode
       with a "dark" attribute on <html>. */
    :host {
      display: inline-flex; margin-right: 8px; flex: none;
      --fg: #0f0f0f; --bg: rgba(0, 0, 0, .05); --bg-hover: rgba(0, 0, 0, .1);
      --focus: #065fd4;
    }
    :host-context(html[dark]) {
      --fg: #f1f1f1; --bg: rgba(255, 255, 255, .1); --bg-hover: rgba(255, 255, 255, .2);
      --focus: #3ea6ff;
    }
    button {
      display: inline-flex; align-items: center; justify-content: center;
      width: 40px; height: 40px; padding: 0; border: 0; border-radius: 50%;
      cursor: pointer; font: inherit;
      color: var(--fg);
      background: var(--bg);
      transition: background-color .2s ease, color .2s ease, transform .1s ease;
    }
    button:hover { background: var(--bg-hover); }
    button:active { transform: scale(.94); }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    svg { fill: currentColor; }
    .bolt { opacity: .55; }
    button[aria-pressed="true"] { background: #ffd700; color: #0f0f0f; }
    button[aria-pressed="true"]:hover { background: #ffe34d; }
    button[aria-pressed="true"] .bolt { opacity: 1; }
    button[disabled] { opacity: .5; cursor: default; }
  `;

  function create(onClick) {
    const host = document.createElement(HOST_TAG);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `<style>${CSS}</style><button type="button" aria-pressed="false" disabled>${ICON}</button>`;
    const button = root.querySelector('button');
    button.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!button.disabled) onClick();
    });

    return {
      element: host,

      // Puts the toggle just left of the like/dislike buttons. YouTube
      // re-renders the action row on navigation, so this is called
      // repeatedly; returns false while the anchor isn't there.
      mount() {
        const anchor = document.querySelector(ANCHOR_SELECTOR);
        if (!anchor) return false;
        if (anchor.previousElementSibling !== host) anchor.before(host);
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
      },

      remove() {
        host.remove();
      },
    };
  }

  // Removes any toggle left over from a previous page.
  function removeAll() {
    document.querySelectorAll(HOST_TAG).forEach((el) => el.remove());
  }

  return { create, removeAll };
})();
