// Adds many channels at once: on YouTube's list of your subscriptions
// (youtube.com/feed/channels), a button opens a checklist of the channels.
// The popup links there with BULK_HASH, which opens the checklist right away.
// The list comes from collaborators.js and is only read when it's opened.
(async () => {
  'use strict';

  const PATH = '/feed/channels';
  const HASH = '#yt-auto-like';
  const HOST_TAG = 'yt-auto-like-bulk';
  const PAGE_SELECTOR = 'ytd-browse[page-subtype="subscriptions-channels"]:not([hidden])';
  const LIST_SELECTOR = `${PAGE_SELECTOR} ytd-section-list-renderer`;
  const READ_EVENT = 'yt-auto-like-read-subscriptions';
  const ATTR = 'data-yt-auto-like-subscriptions';
  const POLL_MS = 500;

  const t = (key, values) => chrome.i18n.getMessage(key, values);

  const CSS = `
    :host { display: block; margin: 16px 0; font: 14px/1.4 Roboto, Arial, sans-serif;
      --fg: #0f0f0f; --muted: #606060; --bg: #fff; --chip: rgba(0, 0, 0, .05); --line: rgba(0, 0, 0, .1); --gold: #e0a800; }
    :host([dark]) { --fg: #f1f1f1; --muted: #aaa; --bg: #212121; --chip: rgba(255, 255, 255, .1);
      --line: rgba(255, 255, 255, .15); --gold: #ffd700; }
    [hidden] { display: none !important; }
    button { border: 0; border-radius: 18px; padding: 0 16px; height: 36px; cursor: pointer; white-space: nowrap;
      background: var(--chip); color: var(--fg); font: 500 14px Roboto, Arial, sans-serif; }
    button:hover { filter: brightness(1.1); }
    button:disabled { opacity: .5; cursor: default; }
    button:focus-visible, input:focus-visible { outline: 2px solid var(--gold); outline-offset: 2px; }
    .primary { background: var(--gold); color: #0f0f0f; }
    .panel { max-width: 720px; padding: 16px; border: 1px solid var(--line); border-radius: 12px;
      background: var(--bg); color: var(--fg); }
    h2 { margin: 0 0 4px; font-size: 18px; font-weight: 500; }
    p { margin: 0 0 12px; color: var(--muted); }
    input[type="search"] { box-sizing: border-box; width: 100%; height: 36px; padding: 0 14px; margin-bottom: 10px;
      border: 1px solid var(--line); border-radius: 18px; background: transparent; color: var(--fg); font: inherit; }
    .row { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; }
    ul { list-style: none; margin: 10px 0; padding: 0; max-height: 420px; overflow-y: auto;
      border-top: 1px solid var(--line); border-bottom: 1px solid var(--line); }
    label { display: flex; align-items: center; gap: 12px; padding: 8px 4px; cursor: pointer; }
    label:hover { background: var(--chip); }
    input[type="checkbox"] { flex: none; width: 18px; height: 18px; margin: 0; accent-color: var(--gold); }
    .name { flex: 1; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    svg { flex: none; width: 18px; height: 18px; fill: var(--muted); }
    .status { flex: 1; color: var(--muted); }
    .status.error { color: #d93025; }
  `;
  const BELL = '<svg viewBox="0 0 24 24" role="img"><path d="M12 22c1.1 0 2-.9 2-2h-4c0 1.1.9 2 2 2zm6-6v-5c0-3.07-1.64-5.64-4.5-6.32V4c0-.83-.67-1.5-1.5-1.5s-1.5.67-1.5 1.5v.68C7.63 5.36 6 7.92 6 11v5l-2 2v1h16v-1l-2-2z"/></svg>';

  let host = null;

  // [{ id, cid, name, bell, picture }] as shown on the page.
  function readSubscriptions() {
    document.dispatchEvent(new Event(READ_EVENT));
    const page = document.querySelector(PAGE_SELECTOR);
    let list = [];
    try {
      list = JSON.parse(page.getAttribute(ATTR)) || [];
    } catch (e) { /* not loaded yet */ }
    if (page) page.removeAttribute(ATTR);
    return list.map(({ url, cid, name, bell, picture }) => ({ id: pathOf(url), cid, name: name || url, bell, picture }));
  }

  // Saved the way content.js does it: with plain letters.
  function pathOf(url) {
    try {
      return decodeURIComponent(url).replace(/\/$/, '');
    } catch (e) {
      return url;
    }
  }

  function create() {
    const el = document.createElement(HOST_TAG);
    const root = el.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>${CSS}</style>
      <button type="button" class="primary" id="open"></button>
      <section class="panel" id="panel" hidden>
        <h2></h2>
        <p></p>
        <input type="search" id="search">
        <div class="row">
          <button type="button" id="bell"></button>
          <button type="button" id="all"></button>
          <button type="button" id="none"></button>
        </div>
        <ul></ul>
        <div class="row">
          <span class="status" role="status"></span>
          <button type="button" id="close"></button>
          <button type="button" class="primary" id="save"></button>
        </div>
      </section>`;
    const $ = (selector) => root.querySelector(selector);
    $('#open').textContent = t('bulk_open');
    $('h2').textContent = t('bulk_title');
    $('p').textContent = t('bulk_hint');
    $('#search').placeholder = t('search_channels');
    $('#search').setAttribute('aria-label', t('search_channels'));
    $('#all').textContent = t('bulk_all');
    $('#none').textContent = t('bulk_none');
    $('#close').textContent = t('bulk_close');
    $('#save').textContent = t('bulk_save');

    let rows = []; // [{ channel, saved, li, box }]; saved: the stored channel, if it's on

    function setStatus(text, isError = false) {
      $('.status').textContent = text;
      $('.status').classList.toggle('error', isError);
    }

    function showCount() {
      setStatus(t('bulk_selected', String(rows.filter(({ box }) => box.checked).length)));
      $('#save').disabled = !rows.some(({ box, saved }) => box.checked !== !!saved);
    }

    function filter() {
      const query = $('#search').value.trim().toLowerCase();
      rows.forEach(({ channel, li }) => {
        li.hidden = !`${channel.name} ${channel.id}`.toLowerCase().includes(query);
      });
    }

    async function load() {
      const saved = await ytAutoLikeStorage.listChannels();
      const byId = new Map(saved.map((channel) => [channel.id.toLowerCase(), channel]));
      const byCid = new Map(saved.filter(({ cid }) => cid).map((channel) => [channel.cid, channel]));
      rows = readSubscriptions().map((channel) => {
        const li = document.createElement('li');
        const label = document.createElement('label');
        const box = document.createElement('input');
        const name = document.createElement('span');
        box.type = 'checkbox';
        name.className = 'name';
        name.textContent = channel.name;
        name.title = channel.id;
        label.append(box, name);
        if (channel.bell) label.insertAdjacentHTML('beforeend', BELL);
        li.append(label);
        const current = byCid.get(channel.cid) || byId.get(channel.id.toLowerCase());
        box.checked = !!current;
        return { channel, saved: current, li, box };
      });
      $('ul').replaceChildren(...rows.map(({ li }) => li));
      const bells = rows.filter(({ channel }) => channel.bell).length;
      $('#bell').hidden = !bells;
      $('#bell').textContent = t('bulk_bell', String(bells));
      filter();
      showCount();
      if (!rows.length) setStatus(t('no_matches'));
      // Pictures for the popup, of the channels that are on.
      ytAutoLikeStorage.savePictures(rows.filter((row) => row.saved)
        .map((row) => ({ id: row.saved.id, picture: row.channel.picture })));
    }

    // Ticks or unticks the channels that are shown.
    function tick(value, matches = () => true) {
      rows.filter((row) => !row.li.hidden && matches(row)).forEach(({ box }) => { box.checked = value; });
      showCount();
    }

    async function save() {
      const add = rows.filter(({ box, saved }) => box.checked && !saved).map(({ channel }) => channel);
      const remove = rows.filter(({ box, saved }) => !box.checked && saved)
        .map(({ channel, saved }) => ({ id: saved.id, cid: channel.cid }));
      $('#save').disabled = true;
      try {
        await ytAutoLikeStorage.updateChannels({ add, remove });
        await load();
        setStatus(t('bulk_saved', [String(add.length), String(remove.length)]));
      } catch (e) {
        $('#save').disabled = false;
        setStatus(t('bulk_failed', String(e.message || e)), true);
      }
    }

    async function open() {
      $('#open').hidden = true;
      $('#panel').hidden = false;
      try {
        await load();
      } catch (e) {
        setStatus(t('bulk_failed', String(e.message || e)), true);
      }
    }

    $('#open').addEventListener('click', open);
    $('#close').addEventListener('click', () => { $('#panel').hidden = true; $('#open').hidden = false; });
    $('#search').addEventListener('input', filter);
    $('#bell').addEventListener('click', () => tick(true, ({ channel }) => channel.bell));
    $('#all').addEventListener('click', () => tick(true));
    $('#none').addEventListener('click', () => tick(false));
    $('#save').addEventListener('click', save);
    $('ul').addEventListener('change', showCount);
    // Typing here must not trigger YouTube's keyboard shortcuts.
    ['keydown', 'keypress', 'keyup'].forEach((type) => root.addEventListener(type, (e) => e.stopPropagation()));
    return { element: el, open };
  }

  // YouTube draws the list after navigation and may redraw it.
  let timer = null;
  let openWhenReady = false;
  function mount() {
    if (location.pathname !== PATH) {
      clearInterval(timer);
      timer = null;
      if (host) host.element.remove();
      host = null;
      return;
    }
    const list = document.querySelector(LIST_SELECTOR);
    if (!list || !list.querySelector('ytd-channel-renderer')) return;
    if (!host) host = create();
    if (list.firstElementChild !== host.element) list.prepend(host.element);
    host.element.toggleAttribute('dark', document.documentElement.hasAttribute('dark'));
    if (openWhenReady) {
      openWhenReady = false;
      host.open();
    }
  }

  function onNavigate() {
    if (location.pathname !== PATH) return mount();
    if (location.hash === HASH) openWhenReady = true;
    if (!timer) timer = setInterval(mount, POLL_MS);
    mount();
  }

  await ytAutoLikeI18n.load();
  document.addEventListener('yt-navigate-finish', onNavigate);
  onNavigate();
})();
