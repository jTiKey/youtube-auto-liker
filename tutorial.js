// First-run tutorial shown on the first YouTube video page after install.
// Loaded before content.js; exposes ytAutoLikeTutorial.maybeShow/hide.
const ytAutoLikeTutorial = (() => {
  'use strict';

  const SEEN_KEY = 'tutorialSeen';
  const HOST_ID = 'yt-auto-like-tutorial';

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

  let host = null;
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

  function hide() {
    if (cleanup) cleanup();
    cleanup = null;
    if (host) host.remove();
    host = null;
  }

  // Shows the tutorial once, after the watch page's metadata has rendered.
  async function maybeShow() {
    if (host || document.getElementById(HOST_ID)) return;
    await ytAutoLikeI18n.load();
    if (await storageGet()) return;
    if (host || !document.querySelector('yt-auto-like-toggle')) return;
    show();
  }

  // "Show the tutorial again" in the popup clears the flag: show it right
  // away if this tab is on a video.
  try {
    chrome.storage.onChanged.addListener((changes, areaName) => {
      if (areaName === 'local' && changes[SEEN_KEY] && !changes[SEEN_KEY].newValue) maybeShow();
    });
  } catch (e) { /* extension context gone */ }

  return { maybeShow, hide };
})();
