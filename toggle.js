// Auto-like segment attached to YouTube's like/dislike pill:
//   ( ♥ | 👍 8.8K | 👎 )
// - The heart segment toggles auto-like for the current channel.
// - When the channel is on, the heart fills gold and a gold ring surrounds
//   the whole pill.
// The segment is a sibling of YouTube's pill (not inserted inside it, since
// YouTube re-renders that component); CSS squares the pill's left corners so
// both read as one control.
// On channel pages, a pill button next to Subscribe does the same:
//   [Subscribe] ( ♥ Auto-like )
// Loaded before content.js; exposes ytAutoLikeToggle.create(...) and
// ytAutoLikeToggle.createChannelButton(...).
const ytAutoLikeToggle = (() => {
  'use strict';

  const HOST_TAG = 'yt-auto-like-toggle';
  const CHANNEL_HOST_TAG = 'yt-auto-like-channel-toggle';
  const CHANNEL_ACTIONS_SELECTOR =
    'ytd-browse[page-subtype="channels"]:not([hidden]) yt-page-header-view-model yt-flexible-actions-view-model';
  const FUSED_ATTR = 'data-yt-auto-like-fused';
  const LIGHT_ATTR = 'data-yt-auto-like-light'; // we draw the rim light instead of YouTube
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
    /* YouTube's rim light covers only its own pill; .light in CSS below replaces
       it with one around the whole control. */
    ytd-watch-metadata[${LIGHT_ATTR}] segmented-like-dislike-button-view-model yt-light-shape,
    ytd-watch-metadata[${LIGHT_ATTR}] segmented-like-dislike-button-view-model yt-light-shape * {
      visibility: hidden !important;
    }
    /* Return YouTube Dislike draws its ratio bar at left: 0 of the button row,
       sized (inline) to the like/dislike pill. Stretch it under our segment
       too, so it spans the whole control like the gold ring. */
    ytd-watch-metadata[${FUSED_ATTR}] #top-level-buttons-computed > .ryd-tooltip {
      left: 0 !important;
      width: var(${WIDTH_VAR}, auto) !important;
    }
    /* Dark theme colours for both buttons (YouTube sets "dark" on <html>).
       Page rules override the :host defaults in SHARED_CSS. They're here
       because Firefox doesn't support :host-context(). */
    html[dark] ${HOST_TAG}, html[dark] ${CHANNEL_HOST_TAG} {
      --fg: #f1f1f1; --bg: rgba(255, 255, 255, .1); --bg-hover: rgba(255, 255, 255, .2);
      --divider: rgba(255, 255, 255, .2); --focus: #3ea6ff;
      --gold: #ffd700;
      --sheen: 255, 255, 255, .046; --rim: 255, 255, 255, .1;
    }
  `;

  // Shared by both buttons: light theme colours (matching YouTube's tonal
  // buttons; GLOBAL_CSS overrides them in dark mode) and the heart's on/off
  // states.
  const SHARED_CSS = `
    :host {
      position: relative; display: inline-flex; flex: none;
      --fg: #0f0f0f; --bg: rgba(0, 0, 0, .05); --bg-hover: rgba(0, 0, 0, .1);
      --divider: rgba(0, 0, 0, .2); --focus: #065fd4;
      --sheen: 255, 255, 255, .154; --rim: 0, 0, 0, .042;
      --gold: #e0a800; /* deeper gold: #ffd700 is too faint on light grey */
    }
    button {
      cursor: pointer; color: var(--fg); background: var(--bg); border: 0;
      transition: background-color .2s ease, color .2s ease, box-shadow .25s ease;
    }
    button:focus-visible { outline: 2px solid var(--focus); outline-offset: 2px; }
    svg { flex: none; fill: currentColor; transition: transform .15s ease; }
    button:active svg { transform: scale(.85); }
    .icon-on { display: none; }
    button[aria-pressed="true"] .icon-off { display: none; }
    button[aria-pressed="true"] .icon-on { display: inline; }
    button[aria-pressed="true"] svg { color: var(--gold); animation: pop .3s ease; }
    @keyframes pop { 50% { transform: scale(1.2); } }
    button[disabled] { opacity: .5; cursor: default; }
    /* Looks like YouTube's own tooltips, which are the same in both themes. */
    .tooltip {
      position: fixed; inset: auto; margin: 0; border: 0; padding: 8px;
      box-sizing: border-box; width: max-content; max-width: calc(100vw - 16px);
      color: #fff; background: rgba(97, 97, 97, .9); border-radius: 4px;
      font: 400 12px/18px "Roboto", "Arial", sans-serif; overflow-wrap: anywhere;
      pointer-events: none; visibility: hidden;
    }
    .tooltip.shown { visibility: visible; animation: tooltip-in .15s ease; }
    @keyframes tooltip-in { from { opacity: 0; } }
  `;

  // Heart segment on the watch page.
  const CSS = `
    ${SHARED_CSS}
    :host { z-index: 1; margin: 0; }
    /* In narrow windows the button is at the window's left edge, where
       YouTube's invisible 20px swipe area for its menu would take clicks on the
       tutorial badge: make room (tutorial.js sets the attribute). */
    @media (max-width: 700px) { :host([data-tutorial-badge]) { margin-left: 12px; } }
    button {
      position: relative; display: inline-flex; align-items: center; justify-content: center;
      width: ${SEGMENT_WIDTH}px; height: 40px; padding: 0 0 0 4px;
      border-radius: 20px 0 0 20px; font: inherit;
    }
    button::after { /* divider, like YouTube's between 👍 and 👎 */
      content: ""; position: absolute; right: 0; top: 8px; bottom: 8px; width: 1px;
      background: var(--divider);
    }

    /* YouTube's rim light over segment + pill: a soft sheen and a 1px edge,
       both fading towards the bottom. Colours measured from YouTube's pill. */
    .light {
      position: absolute; left: 0; top: 0; height: 40px; width: 0;
      border-radius: 20px; pointer-events: none;
    }
    .light::before, .light::after { content: ""; position: absolute; inset: 0; border-radius: inherit; }
    .light::before {
      background: rgba(var(--sheen));
      mask: linear-gradient(#000 12%, rgba(0, 0, 0, .9) 28%, rgba(0, 0, 0, .5) 52%, rgba(0, 0, 0, .28) 68%, rgba(0, 0, 0, .1) 85%, transparent 97%);
    }
    .light::after {
      box-sizing: border-box; border: 1px solid rgba(var(--rim));
      mask: linear-gradient(#000, rgba(0, 0, 0, .8) 15%, rgba(0, 0, 0, .28) 50%, transparent 84%);
    }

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

  // YouTube-style tooltip centered below `button` (above it if there's no room
  // below), shown on hover and keyboard focus. It's a popover (where supported),
  // so the page can't clip or cover it.
  // Hidden from screen readers: the button's aria-label has the same text.
  function createTooltip(root, button) {
    const GAP = 16; // px between button and tooltip, like YouTube's
    const EDGE = 8; // px, minimum distance from the window's sides
    const tooltip = document.createElement('div');
    tooltip.className = 'tooltip';
    tooltip.setAttribute('popover', 'manual');
    tooltip.setAttribute('aria-hidden', 'true');
    root.append(tooltip);

    function place() {
      const anchor = button.getBoundingClientRect();
      const { width, height } = tooltip.getBoundingClientRect();
      // Without scrollbars, which would cover the tooltip.
      const { clientWidth, clientHeight } = document.documentElement;
      const max = clientWidth - width - EDGE;
      const left = anchor.left + (anchor.width - width) / 2;
      tooltip.style.left = `${Math.max(EDGE, Math.min(left, max))}px`;
      const below = anchor.bottom + GAP;
      const above = anchor.top - GAP - height;
      const flip = below + height > clientHeight && above >= 0;
      tooltip.style.top = `${flip ? above : below}px`;
    }

    function hide() {
      tooltip.classList.remove('shown');
      tooltip.togglePopover?.(false);
      window.removeEventListener('scroll', hide, true);
    }

    function show() {
      if (!tooltip.textContent) return; // state not known yet
      tooltip.togglePopover?.(true);
      tooltip.classList.add('shown');
      place();
      window.addEventListener('scroll', hide, true);
    }

    // Touch has no hover: a tap would leave the tooltip on screen.
    button.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') show(); });
    button.addEventListener('pointerleave', hide);
    button.addEventListener('focus', () => { if (button.matches(':focus-visible')) show(); });
    button.addEventListener('blur', hide);
    button.addEventListener('click', hide);

    return {
      hide,
      setText(text) {
        if (tooltip.textContent === text) return;
        tooltip.textContent = text;
        if (tooltip.classList.contains('shown')) place();
      },
    };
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
      <button type="button" aria-pressed="false" disabled>${HEART_ICON}</button>
      <div class="light" hidden></div>
      <slot></slot>`; // the slot shows tutorial.js's "i" badge
    const button = root.querySelector('button');
    const ring = root.querySelector('.ring');
    const light = root.querySelector('.light');
    const tooltip = createTooltip(root, button);

    button.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!button.disabled) onToggle();
    });

    // Sizes the ring and the rim light to YouTube's pill, which changes width
    // with the like count and is re-rendered by YouTube.
    function layout() {
      const pill = document.querySelector(PILL_SELECTOR);
      if (!pill) return;
      const width = `${Math.round(pill.getBoundingClientRect().right - host.getBoundingClientRect().left)}px`;
      ring.style.width = width;
      light.style.width = width;
      const metadata = getMetadata();
      // Not every YouTube layout has the rim light. Never hide one that holds
      // the buttons themselves.
      const shape = pill.querySelector('yt-light-shape');
      const hasLight = !!shape && !shape.querySelector('button');
      light.hidden = !hasLight;
      if (metadata) metadata.toggleAttribute(LIGHT_ATTR, hasLight);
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
        const name = channelName || chrome.i18n.getMessage('this_channel');
        const text = enabled
          ? chrome.i18n.getMessage('toggle_on', name)
          : chrome.i18n.getMessage('toggle_off', name);
        button.disabled = false;
        button.setAttribute('aria-pressed', String(enabled));
        button.setAttribute('aria-label', text);
        tooltip.setText(text);
        ring.classList.toggle('on', enabled);
      },

      remove() {
        tooltip.hide();
        host.remove();
        const metadata = getMetadata();
        if (metadata && !document.querySelector(HOST_TAG)) {
          metadata.removeAttribute(FUSED_ATTR);
          metadata.removeAttribute(LIGHT_ATTR);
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
      metadata.removeAttribute(LIGHT_ATTR);
      metadata.style.removeProperty(WIDTH_VAR);
    }
  }

  // ---- Channel page: pill button next to Subscribe --------------------------

  const CHANNEL_CSS = `
    ${SHARED_CSS}
    :host { margin-left: 8px; }
    button:hover { background: var(--bg-hover); }
    button {
      display: inline-flex; align-items: center; gap: 6px;
      height: 40px; padding: 0 16px 0 12px; border-radius: 20px;
      font: 500 14px/1 "Roboto", "Arial", sans-serif; white-space: nowrap;
    }
    button[aria-pressed="true"] { box-shadow: 0 0 0 2px var(--gold); }
  `;

  function findSubscribeAction() {
    const actions = document.querySelector(CHANNEL_ACTIONS_SELECTOR);
    if (!actions) return null;
    // Subscribe is YouTube's first action; skip our own button if it's there.
    return [...actions.children].find((el) => el.tagName.toLowerCase() !== CHANNEL_HOST_TAG) || null;
  }

  // onToggle(): button clicked.
  function createChannelButton({ onToggle }) {
    injectGlobalStyle();

    const host = document.createElement(CHANNEL_HOST_TAG);
    const root = host.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>${CHANNEL_CSS}</style>
      <button type="button" aria-pressed="false" disabled>${HEART_ICON}<span>${chrome.i18n.getMessage('toggle_auto_like')}</span></button>`;
    const button = root.querySelector('button');
    const label = root.querySelector('span');
    const tooltip = createTooltip(root, button);

    button.addEventListener('click', (e) => {
      e.stopPropagation();
      if (!button.disabled) onToggle();
    });

    return {
      element: host,

      // Places the button right after Subscribe. Called repeatedly, since
      // YouTube re-renders the header; returns false while it isn't there.
      mount() {
        const subscribe = findSubscribeAction();
        if (!subscribe) return false;
        if (subscribe.nextElementSibling !== host) subscribe.after(host);
        return true;
      },

      update({ enabled, channelName }) {
        const name = channelName || chrome.i18n.getMessage('this_channel');
        const text = enabled
          ? chrome.i18n.getMessage('toggle_on', name)
          : chrome.i18n.getMessage('toggle_off', name);
        button.disabled = false;
        button.setAttribute('aria-pressed', String(enabled));
        button.setAttribute('aria-label', text);
        tooltip.setText(text);
        label.textContent = chrome.i18n.getMessage(enabled ? 'toggle_auto_liking' : 'toggle_auto_like');
      },

      remove() {
        tooltip.hide();
        host.remove();
      },
    };
  }

  function removeAllChannelButtons() {
    document.querySelectorAll(CHANNEL_HOST_TAG).forEach((el) => el.remove());
  }

  return { create, removeAll, createChannelButton, removeAllChannelButtons };
})();
