// First-run tutorial. Until it has been seen, a glowing "i" badge sits on the
// heart button of YouTube video pages; clicking it opens the tutorial, and
// closing the tutorial removes the badge for good.
// Loaded before content.js; exposes ytAutoLikeTutorial.maybeShow/hide.
const ytAutoLikeTutorial = (() => {
  'use strict';

  const SEEN_KEY = 'tutorialSeen';
  const HOST_ID = 'yt-auto-like-tutorial';
  const BADGE_TAG = 'yt-auto-like-tutorial-badge';
  const BADGE_ATTR = 'data-tutorial-badge';

  // A function, so the text is read after the language is loaded.
  function steps() { return [
    {
      title: chrome.i18n.getMessage('tutorial_1_title'),
      body: chrome.i18n.getMessage('tutorial_1_body'),
      target: null,
    },
    {
      title: chrome.i18n.getMessage('tutorial_2_title'),
      body: chrome.i18n.getMessage('tutorial_2_body'),
      target: () =>
        visible(document.querySelector('yt-auto-like-toggle')) ||
        document.querySelector('ytd-watch-metadata segmented-like-dislike-button-view-model'),
    },
    {
      title: chrome.i18n.getMessage('tutorial_3_title'),
      body: chrome.i18n.getMessage('tutorial_3_body'),
      target: () => document.querySelector('ytd-watch-metadata #menu like-button-view-model'),
    },
    {
      title: chrome.i18n.getMessage('tutorial_bell_title'),
      body: chrome.i18n.getMessage('tutorial_bell_body'),
      target: () => document.querySelector('#notification-preference-button button'),
    },
    {
      title: chrome.i18n.getMessage('tutorial_4_title'),
      body: chrome.i18n.getMessage('tutorial_4_body'),
      target: null,
    },
  ]; }

  let host = null;  // the open tutorial
  let badge = null; // the "i" that opens it
  let cleanup = null;

  function visible(el) {
    if (!el) return null;
    if (typeof el.checkVisibility === 'function') {
      return el.checkVisibility({ visibilityProperty: true }) ? el : null;
    }
    return el.getClientRects().length ? el : null;
  }

  function storageGet() {
    return new Promise((resolve) => {
      try {
        chrome.storage.local.get(SEEN_KEY, (items) => resolve(!!(items && items[SEEN_KEY])));
      } catch (e) {
        resolve(true); // storage unavailable (e.g. extension reloaded): don't nag
      }
    });
  }

  function markSeen() {
    try {
      chrome.storage.local.set({ [SEEN_KEY]: true });
    } catch (e) { /* extension context gone */ }
  }

  function isDark() {
    return document.documentElement.hasAttribute('dark');
  }

  const CSS = `
    :host { all: initial; }
    .ring {
      position: fixed; pointer-events: none; z-index: 2147483646;
      border: 2px solid #ffd700; border-radius: 20px;
      box-shadow: 0 0 0 4px rgba(255, 215, 0, .35);
      transition: all .25s ease;
    }
    .card {
      position: fixed; z-index: 2147483647; width: 320px; box-sizing: border-box;
      padding: 16px 18px 14px; border-radius: 12px;
      font: 14px/1.45 Roboto, Arial, sans-serif;
      box-shadow: 0 8px 28px rgba(0, 0, 0, .35);
      transition: top .25s ease, left .25s ease;
    }
    .light { background: #fff; color: #0f0f0f; }
    .dark  { background: #282828; color: #f1f1f1; }
    .head { display: flex; align-items: center; gap: 8px; margin-bottom: 6px; }
    .title { font-size: 16px; font-weight: 500; flex: 1; }
    .close {
      border: 0; background: none; color: inherit; font-size: 20px; line-height: 1;
      cursor: pointer; opacity: .6; padding: 2px 4px;
    }
    .close:hover { opacity: 1; }
    .body { margin: 0 0 14px; }
    .foot { display: flex; align-items: center; gap: 8px; }
    .dots { flex: 1; display: flex; gap: 5px; }
    .dot { width: 7px; height: 7px; border-radius: 50%; background: currentColor; opacity: .25; }
    .dot.on { opacity: .9; }
    button.nav {
      border: 0; border-radius: 18px; padding: 7px 14px; cursor: pointer;
      font: 500 14px Roboto, Arial, sans-serif;
    }
    .back { background: transparent; color: inherit; }
    .back:hover { background: rgba(128, 128, 128, .2); }
    .next { background: #ffd700; color: #0f0f0f; }
    .next:hover { background: #ffe34d; }
  `;

  // On the heart button's rounded left end, vertically centred: YouTube cuts off
  // anything more than 8px above the button (or, in narrow windows, left of it).
  const BADGE_CSS = `
    :host { all: initial; position: absolute; top: 11px; left: -8px; z-index: 2; }
    button {
      display: block; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 50%;
      background: #ffd700; color: #0f0f0f; cursor: pointer;
      font: italic 700 13px/18px Georgia, "Times New Roman", serif; text-align: center;
      box-shadow: 0 0 6px 2px rgba(255, 200, 0, .7);
      animation: glow 1.6s ease-in-out infinite;
    }
    button:hover { background: #ffe34d; }
    button:focus-visible { outline: 2px solid #065fd4; outline-offset: 2px; }
    @keyframes glow { 50% { box-shadow: 0 0 12px 5px rgba(255, 200, 0, .9); } }
    @media (prefers-reduced-motion: reduce) { button { animation: none; } }
  `;

  function render(root, index, onDone) {
    const list = steps();
    const step = list[index];
    const last = index === list.length - 1;
    root.innerHTML = `
      <style>${CSS}</style>
      <div class="ring" hidden></div>
      <div class="card ${isDark() ? 'dark' : 'light'}" role="dialog" aria-label="${chrome.i18n.getMessage('tutorial_dialog_label')}">
        <div class="head">
          <div class="title">${step.title}</div>
          <button class="close" aria-label="${chrome.i18n.getMessage('tutorial_close')}">&times;</button>
        </div>
        <p class="body">${step.body}</p>
        <div class="foot">
          <div class="dots">${list.map((_, i) => `<span class="dot${i === index ? ' on' : ''}"></span>`).join('')}</div>
          ${index > 0 ? `<button class="nav back">${chrome.i18n.getMessage('tutorial_back')}</button>` : ''}
          <button class="nav next">${chrome.i18n.getMessage(last ? 'tutorial_done' : 'tutorial_next')}</button>
        </div>
      </div>`;

    root.querySelector('.close').onclick = onDone;
    root.querySelector('.next').onclick = () => (last ? onDone() : render(root, index + 1, onDone));
    const back = root.querySelector('.back');
    if (back) back.onclick = () => render(root, index - 1, onDone);

    const target = step.target && step.target();
    if (target) target.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    position(root, target);
    root.currentTarget = target;
  }

  function position(root, target) {
    const card = root.querySelector('.card');
    const ring = root.querySelector('.ring');
    if (!card) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cw = card.offsetWidth;
    const ch = card.offsetHeight;
    const r = target && target.getBoundingClientRect();

    if (!r || r.width === 0 || r.bottom < 0 || r.top > vh) {
      ring.hidden = true;
      card.style.left = `${Math.round((vw - cw) / 2)}px`;
      card.style.top = `${Math.round((vh - ch) / 2)}px`;
      return;
    }

    const pad = 6;
    ring.hidden = false;
    Object.assign(ring.style, {
      left: `${r.left - pad}px`, top: `${r.top - pad}px`,
      width: `${r.width + pad * 2}px`, height: `${r.height + pad * 2}px`,
    });

    const gap = 14;
    let top = r.bottom + gap;
    if (top + ch > vh - 8) top = r.top - ch - gap; // no room below: show above
    top = Math.max(8, Math.min(top, vh - ch - 8));
    const left = Math.max(8, Math.min(r.left, vw - cw - 8));
    card.style.left = `${Math.round(left)}px`;
    card.style.top = `${Math.round(top)}px`;
  }

  // Puts the badge on the heart button. It's a child of that button's element,
  // so it moves and disappears together with it.
  function showBadge(toggle) {
    removeBadge();
    badge = document.createElement(BADGE_TAG);
    const root = badge.attachShadow({ mode: 'open' });
    const label = chrome.i18n.getMessage('tutorial_open');
    root.innerHTML = `<style>${BADGE_CSS}</style><button type="button" title="${label}" aria-label="${label}">i</button>`;
    root.querySelector('button').addEventListener('click', (e) => {
      e.stopPropagation();
      if (!host) show();
    });
    toggle.append(badge);
    toggle.setAttribute(BADGE_ATTR, ''); // toggle.js makes room for it in narrow windows
  }

  function removeBadge() {
    if (badge && badge.parentNode) badge.parentNode.removeAttribute(BADGE_ATTR);
    if (badge) badge.remove();
    badge = null;
  }

  function show() {
    host = document.createElement('div');
    host.id = HOST_ID;
    const root = host.attachShadow({ mode: 'open' });
    document.body.appendChild(host);

    const finish = () => {
      markSeen();
      hide();
    };

    let frame = 0;
    const reposition = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => position(root, root.currentTarget));
    };
    const onKey = (e) => { if (e.key === 'Escape') finish(); };
    window.addEventListener('scroll', reposition, true);
    window.addEventListener('resize', reposition);
    document.addEventListener('keydown', onKey);
    cleanup = () => {
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', reposition);
      document.removeEventListener('keydown', onKey);
      cancelAnimationFrame(frame);
    };

    render(root, 0, finish);
  }

  // Removes the tutorial and its badge from the page.
  function hide() {
    removeBadge();
    if (cleanup) cleanup();
    cleanup = null;
    if (host) host.remove();
    host = null;
  }

  // Shows the badge if the tutorial hasn't been seen, once the heart button is
  // on the page. Called for every video, as each one gets a new heart button.
  async function maybeShow() {
    await ytAutoLikeI18n.load();
    if (await storageGet()) return;
    const toggle = document.querySelector('yt-auto-like-toggle');
    if (!toggle || (badge && badge.parentNode === toggle)) return;
    showBadge(toggle);
  }

  // "Show the tutorial again" in the popup clears the flag: show the badge
  // right away if this tab is on a video. Once the tutorial is closed in
  // another tab, the badge goes away here too.
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName !== 'local' || !changes[SEEN_KEY]) return;
      if (!changes[SEEN_KEY].newValue) maybeShow();
      else if (!host) removeBadge();
    });
  } catch (e) { /* extension context gone */ }

  return { maybeShow, hide };
})();
