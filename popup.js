(async () => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // Fills in the data-i18n attributes from _locales (chrome.i18n can't be used
  // from HTML). The messages are this extension's own, so they're set as HTML.
  function applyI18n() {
    document.querySelectorAll('[data-i18n]').forEach((el) => {
      el.innerHTML = chrome.i18n.getMessage(el.dataset.i18n);
    });
    document.querySelectorAll('[data-i18n-title]').forEach((el) => {
      el.title = chrome.i18n.getMessage(el.dataset.i18nTitle);
    });
    document.querySelectorAll('[data-i18n-aria-label]').forEach((el) => {
      el.setAttribute('aria-label', chrome.i18n.getMessage(el.dataset.i18nAriaLabel));
    });
    document.querySelectorAll('[data-i18n-placeholder]').forEach((el) => {
      el.placeholder = chrome.i18n.getMessage(el.dataset.i18nPlaceholder);
      el.setAttribute('aria-label', el.placeholder);
    });
    document.querySelectorAll('[data-i18n-alt]').forEach((el) => {
      el.alt = chrome.i18n.getMessage(el.dataset.i18nAlt);
    });
  }

  // ---- Tabs -----------------------------------------------------------------

  const tabs = {
    channels: $('tab-channels'), history: $('tab-history'), backup: $('tab-backup'), settings: $('tab-settings'),
  };

  // The page also opens in a full tab (?full=1), because Chrome closes the
  // toolbar popup as soon as a file picker opens.
  const params = new URLSearchParams(location.search);
  const isFullTab = params.get('full') === '1';
  if (isFullTab) document.body.classList.add('full');

  function selectTab(name) {
    Object.entries(tabs).forEach(([key, tab]) => {
      tab.setAttribute('aria-selected', String(key === name));
      $(`panel-${key}`).hidden = key !== name;
    });
  }
  Object.entries(tabs).forEach(([key, tab]) => tab.addEventListener('click', () => selectTab(key)));

  if (params.get('tab') && tabs[params.get('tab')]) selectTab(params.get('tab'));
  if (params.get('replace') === '1') $('replace').checked = true;

  // ---- Helpers --------------------------------------------------------------

  function link(href, text, title) {
    const a = document.createElement('a');
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = text;
    if (title) a.title = title;
    return a;
  }

  function removeButton(label, onClick) {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = '×';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.addEventListener('click', async () => {
      button.disabled = true;
      await onClick();
    });
    return button;
  }

  // The channel's picture, if there's a saved copy (loading it from here would
  // tell Google when the popup is opened). Otherwise a circle with its initial,
  // always the same colour for a channel.
  function avatar(name, id, picture) {
    if (picture) {
      const img = document.createElement('img');
      img.className = 'avatar';
      img.alt = '';
      img.src = picture;
      return img;
    }
    const el = document.createElement('span');
    el.className = 'avatar';
    el.setAttribute('aria-hidden', 'true');
    el.textContent = ([...name.replace(/^[^\p{L}\p{N}]+/u, '')][0] || '#').toUpperCase();
    const hue = [...id].reduce((hash, char) => (hash * 31 + char.codePointAt(0)) % 360, 0);
    el.style.setProperty('--hue', hue);
    return el;
  }

  function item(picture, mainText, mainHref, subText, removeLabel, onRemove) {
    const li = document.createElement('li');
    const main = document.createElement('div');
    main.className = 'main';
    main.append(link(mainHref, mainText, mainText));
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = subText;
    main.append(sub);
    li.append(picture, main, removeButton(removeLabel, onRemove));
    return li;
  }

  function ago(timestamp) {
    const relativeTime = new Intl.RelativeTimeFormat(ytAutoLikeI18n.locale(), { numeric: 'auto' });
    const seconds = Math.round((timestamp - Date.now()) / 1000);
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800],
      ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) return relativeTime.format(Math.round(seconds / size), unit);
    }
    return chrome.i18n.getMessage('just_now');
  }

  // total: how many there are without the search.
  function showList(name, items, total) {
    $(name).replaceChildren(...items);
    $(name).hidden = items.length === 0;
    $(`${name}-empty`).hidden = total !== 0;
    $(`${name}-none`).hidden = total === 0 || items.length !== 0;
    // Short lists don't need a search, but never hide one that's in use.
    $(`${name}-search`).hidden = total <= SEARCH_FROM && !$(`${name}-search`).value;
  }

  const SEARCH_FROM = 10; // entries

  // Entries where any of the texts contains what's in the search box.
  function search(name, entries, texts) {
    const query = $(`${name}-search`).value.trim().toLowerCase();
    if (!query) return entries;
    return entries.filter((entry) => texts(entry).some((text) => (text || '').toLowerCase().includes(query)));
  }

  const countText = (n) => (n ? ` ${n}` : '');

  // ---- Channels -------------------------------------------------------------

  async function renderChannels() {
    const channels = await ytAutoLikeStorage.listChannels();
    const pictures = await ytAutoLikeStorage.getPictures(channels.map(({ id }) => id));
    showList('channels', search('channels', channels, ({ name, id }) => [name, id]).map((channel) => {
      const name = channel.name || channel.id;
      const handle = channel.id.startsWith('/@') ? channel.id.slice(1) : '';
      const sub = [
        handle && handle !== name ? handle : chrome.i18n.getMessage('added_ago', ago(channel.addedAt)),
        channel.source === 'bell' ? chrome.i18n.getMessage('via_bell') : '',
      ].filter(Boolean).join(' · ');
      return item(
        avatar(name, channel.id, pictures[channel.id]),
        name,
        `https://www.youtube.com${channel.id}/videos`,
        sub,
        chrome.i18n.getMessage('stop_auto_liking', name),
        // The user's choice: the bell won't turn it back on.
        () => ytAutoLikeStorage.disableChannel(channel.id, { optOut: true, cid: channel.cid })
      );
    }), channels.length);
    $('channels-count').textContent = countText(channels.length);
  }

  $('channels-search').addEventListener('input', renderChannels);

  $('add-subscriptions').addEventListener('click', () => {
    chrome.tabs.create({ url: 'https://www.youtube.com/feed/channels#yt-auto-like' }); // see bulk.js
  });

  // ---- History --------------------------------------------------------------

  // Only PAGE_SIZE rows are built at first; "Show more" adds the next page.
  // Storage can't return entries newest-first, so the full list is still read,
  // but building rows is what gets slow with a long history.
  const PAGE_SIZE = 10;
  let historyShown = PAGE_SIZE;

  async function renderHistory() {
    const videos = await ytAutoLikeStorage.listLikedVideos();
    const found = search('history', videos, ({ title, channelName }) => [title, channelName]);
    const visible = found.slice(0, historyShown);
    // The channel's picture; only channels that are on have one.
    const pictures = await ytAutoLikeStorage.getPictures([...new Set(visible.map((video) => video.channelId || ''))]);
    showList('history', visible.map((video) => item(
      avatar(video.channelName || video.channelId || '', video.channelId || '', pictures[video.channelId]),
      video.title || video.id,
      `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`,
      `${video.channelName || video.channelId || ''} · ${ago(video.likedAt)}`,
      chrome.i18n.getMessage('remove_from_history'),
      () => ytAutoLikeStorage.removeLikedVideo(video.id)
    )), videos.length);
    $('history-count').textContent = countText(videos.length);
    $('history-footer').hidden = videos.length === 0;

    const remaining = found.length - visible.length;
    $('show-more').hidden = remaining <= 0;
    $('show-more').textContent = chrome.i18n.getMessage('show_more', String(Math.min(PAGE_SIZE, remaining)));

    delete $('clear-history').dataset.confirm;
    $('clear-history').textContent = chrome.i18n.getMessage('clear_history');
  }

  $('history-search').addEventListener('input', () => {
    historyShown = PAGE_SIZE;
    renderHistory();
  });

  $('show-more').addEventListener('click', () => {
    historyShown += PAGE_SIZE;
    renderHistory();
  });

  $('clear-history').addEventListener('click', async () => {
    if (!$('clear-history').dataset.confirm) {
      $('clear-history').dataset.confirm = '1';
      $('clear-history').textContent = chrome.i18n.getMessage('clear_history_confirm');
      return;
    }
    await ytAutoLikeStorage.clearLikedVideos();
  });

  // ---- Settings -------------------------------------------------------------

  const SWITCHES = {
    'setting-bell': 'bellAutoLike', 'setting-shorts': 'likeShorts', 'setting-live': 'skipLive',
  };

  async function renderSettings() {
    const settings = await ytAutoLikeStorage.getSettings();
    Object.entries(SWITCHES).forEach(([id, key]) => { $(id).checked = settings[key]; });
    $('setting-like-after').value = settings.likeAfter;
    $('setting-min-length').value = String(settings.minLength);
    renderPause(settings.pausedUntil);
    $('setting-language').value = settings.language || '';
  }

  // Saves a setting; if that fails, shows the real state again.
  async function saveSettings(patch) {
    try {
      await ytAutoLikeStorage.updateSettings(patch);
    } catch (e) {
      await renderSettings();
    }
  }

  Object.entries(SWITCHES).forEach(([id, key]) => {
    $(id).addEventListener('change', () => saveSettings({ [key]: $(id).checked }));
  });
  $('setting-like-after').addEventListener('change', () => saveSettings({ likeAfter: $('setting-like-after').value }));
  $('setting-min-length').addEventListener('change', () => saveSettings({ minLength: Number($('setting-min-length').value) }));

  // Paused until a time, or until resumed (FOREVER: the latest date there is).
  const FOREVER = 8.64e15;
  const HOUR = 60 * 60 * 1000;

  function renderPause(until) {
    const paused = until > Date.now();
    $('paused').hidden = !paused;
    if (!paused) {
      $('setting-pause').value = '';
      return;
    }
    // How long was chosen isn't saved, only when it ends.
    $('setting-pause').value = until >= FOREVER ? 'forever' : until - Date.now() > HOUR ? '24' : '1';
    const time = new Date(Math.min(until, FOREVER)).toLocaleString(ytAutoLikeI18n.locale(), {
      weekday: 'short', hour: 'numeric', minute: '2-digit',
    });
    $('paused-text').textContent = until >= FOREVER
      ? chrome.i18n.getMessage('paused')
      : chrome.i18n.getMessage('paused_until', time);
  }

  $('setting-pause').addEventListener('change', () => {
    const { value } = $('setting-pause');
    const until = value === 'forever' ? FOREVER : value ? Date.now() + Number(value) * HOUR : 0;
    saveSettings({ pausedUntil: until });
  });
  $('resume').addEventListener('click', () => saveSettings({ pausedUntil: 0 }));

  $('setting-language').addEventListener('change', async () => {
    try {
      await ytAutoLikeStorage.updateSettings({ language: $('setting-language').value });
    } catch (e) {
      return renderSettings();
    }
    // Strings are drawn once at load, so reopen this page in the new language.
    location.href = `popup.html?${isFullTab ? 'full=1&' : ''}tab=settings`;
  });

  // Puts an "i" button before each explanation (Settings and Backup tabs); the CSS shows the
  // explanation while the button is hovered or focused.
  document.querySelectorAll('.hint').forEach((hint, i) => {
    hint.id = `hint-${i}`;

    const info = document.createElement('button');
    info.type = 'button';
    info.className = 'info';
    info.textContent = 'i';
    info.setAttribute('aria-labelledby', hint.id);
    hint.previousElementSibling.after(info); // no space in between: see the CSS
    // Otherwise the switch's name would include the button's.
    const input = hint.closest('.setting')?.querySelector('input');
    if (input) {
      const label = hint.parentNode.querySelector('.label');
      label.id = `label-${i}`;
      input.setAttribute('aria-labelledby', label.id);
    }

    // Opens upwards when there's no room below.
    const place = () => {
      hint.classList.remove('above');
      hint.classList.toggle('above', hint.getBoundingClientRect().bottom > document.documentElement.clientHeight);
    };
    info.addEventListener('pointerenter', () => {
      // A clicked "i" keeps focus: close its explanation, so only one is open.
      const open = document.activeElement;
      if (open !== info && open?.classList.contains('info')) open.blur();
      place();
    });
    info.addEventListener('focus', place);
    info.addEventListener('click', (e) => e.preventDefault()); // don't flip the switch
  });

  $('show-tutorial').addEventListener('click', async () => {
    try {
      await ytAutoLikeStorage.resetTutorial();
      $('tutorial-status').textContent = chrome.i18n.getMessage('settings_tutorial_done');
    } catch (e) {
      $('tutorial-status').textContent = chrome.i18n.getMessage('settings_tutorial_error', String(e.message || e));
    }
  });

  // ---- Backup ---------------------------------------------------------------

  function setStatus(message, kind = '') {
    $('backup-status').textContent = message;
    $('backup-status').className = `status ${kind}`;
  }

  $('export').addEventListener('click', async () => {
    try {
      const data = await ytAutoLikeStorage.exportData();
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `youtube-auto-like-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      setStatus(chrome.i18n.getMessage('export_done', [plural(data.channels.length, 'channel'), plural(data.history.length, 'video')]), 'ok');
    } catch (e) {
      setStatus(chrome.i18n.getMessage('export_failed', String(e.message || e)), 'error');
    }
  });

  const plural = (n, word) => chrome.i18n.getMessage(`${word}_${n === 1 ? 'one' : 'other'}`, String(n));

  $('replace').addEventListener('change', () => {
    delete $('import').dataset.confirm;
    $('import').textContent = chrome.i18n.getMessage('backup_import_button');
  });

  $('import').addEventListener('click', () => {
    if (!isFullTab) {
      // The file picker would close the popup; continue in a tab.
      const replace = $('replace').checked ? '&replace=1' : '';
      chrome.tabs.create({ url: chrome.runtime.getURL(`popup.html?full=1&tab=backup${replace}`) });
      window.close();
      return;
    }
    if ($('replace').checked && !$('import').dataset.confirm) {
      $('import').dataset.confirm = '1';
      $('import').textContent = chrome.i18n.getMessage('backup_import_confirm');
      return;
    }
    $('import-file').click();
  });

  $('import-file').addEventListener('change', async () => {
    const file = $('import-file').files[0];
    $('import-file').value = '';
    if (!file) return;
    const replace = $('replace').checked;
    $('import').disabled = true;
    setStatus(chrome.i18n.getMessage('importing'));
    try {
      let raw;
      try {
        raw = JSON.parse(await file.text());
      } catch (e) {
        throw new Error(chrome.i18n.getMessage('import_invalid_json'));
      }
      const parsed = ytAutoLikeStorage.parseExport(raw);
      const result = await ytAutoLikeStorage.importData(parsed, { replace });
      const skipped = result.channelsSkipped + result.historySkipped;
      const counts = [plural(result.channelsAdded, 'channel'), plural(result.historyAdded, 'video')];
      const key = replace ? 'replace_done' : 'import_done';
      const message = skipped
        ? chrome.i18n.getMessage(`${key}_skipped`, [...counts, String(skipped)])
        : chrome.i18n.getMessage(key, counts);
      setStatus(
        parsed.installId
          ? `${message} ${chrome.i18n.getMessage('from_install', parsed.installId.slice(0, 8))}`
          : message,
        'ok'
      );
    } catch (e) {
      setStatus(e.message || String(e), 'error');
    } finally {
      $('import').disabled = false;
      delete $('import').dataset.confirm;
      $('import').textContent = chrome.i18n.getMessage('backup_import_button');
    }
  });

  $('copy-id').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('install-id').textContent);
    $('copy-id').textContent = chrome.i18n.getMessage('copied');
    setTimeout(() => { $('copy-id').textContent = chrome.i18n.getMessage('copy'); }, 1500);
  });

  // ---- Google Drive sync (done by background.js) ------------------------------

  const askBackground = async (message) => {
    try {
      return await chrome.runtime.sendMessage(message);
    } catch (e) {
      return null; // no background script, or it was restarted
    }
  };

  function driveError({ code, detail }) {
    if (code === 'cancelled') return ''; // the user closed Google's window
    return chrome.i18n.getMessage(`drive_error_${code}`, detail || code);
  }

  function showDrive(answer) {
    $('drive').hidden = !answer?.available;
    if (!answer?.available) return;
    const { state } = answer;
    const error = answer.error || state?.error;
    const signedOut = !state || state.error?.code === 'auth';
    $('drive-account').hidden = !state?.email;
    $('drive-account').textContent = state?.email || '';
    $('drive-connect').hidden = !signedOut;
    $('drive-connect').textContent = chrome.i18n.getMessage(state ? 'drive_reconnect' : 'drive_connect');
    $('drive-connected').hidden = !state;
    $('drive-sync').hidden = signedOut;
    const time = state?.lastSync && new Date(state.lastSync).toLocaleString(ytAutoLikeI18n.locale(), {
      dateStyle: 'medium', timeStyle: 'short',
    });
    $('drive-status').textContent = error ? driveError(error) : time ? chrome.i18n.getMessage('drive_last', time) : '';
    $('drive-status').className = `status ${error ? 'error' : ''}`;
  }

  let driveBusy = false;
  async function driveAction(message, progress) {
    const buttons = ['drive-connect', 'drive-sync', 'drive-disconnect'].map($);
    driveBusy = true;
    buttons.forEach((button) => { button.disabled = true; });
    $('drive-status').className = 'status';
    $('drive-status').textContent = progress;
    const answer = await askBackground(message);
    driveBusy = false;
    buttons.forEach((button) => { button.disabled = false; });
    showDrive(answer || await askBackground({ type: 'drive-status' }));
  }

  // Firefox has its own question about data leaving the browser. It must be
  // asked directly in the click.
  function allowFirefoxTransfer() {
    const optional = chrome.runtime.getManifest().browser_specific_settings?.gecko?.data_collection_permissions?.optional;
    if (typeof browser === 'undefined' || !optional || !chrome.runtime.getURL('').startsWith('moz-extension:')) return true;
    return browser.permissions.request({ data_collection: optional });
  }

  $('drive-connect').addEventListener('click', async () => {
    if (await allowFirefoxTransfer()) driveAction({ type: 'drive-connect' }, chrome.i18n.getMessage('drive_connecting'));
  });
  $('drive-sync').addEventListener('click', () => driveAction({ type: 'drive-sync' }, chrome.i18n.getMessage('drive_syncing')));
  $('drive-disconnect').addEventListener('click', () => driveAction(
    { type: 'drive-disconnect', deleteCopy: $('drive-delete').checked }, ''
  ));

  await ytAutoLikeI18n.load();
  applyI18n();

  askBackground({ type: 'drive-status' }).then(showDrive);
  chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (areaName !== 'local' || !changes.driveSync || driveBusy) return;
    const answer = await askBackground({ type: 'drive-status' });
    if (!driveBusy) showDrive(answer);
  });

  ytAutoLikeStorage.getInstallId().then((id) => { $('install-id').textContent = id; });

  ytAutoLikeStorage.onChannelsChanged(renderChannels);
  ytAutoLikeStorage.onPicturesChanged(() => { renderChannels(); renderHistory(); });
  ytAutoLikeStorage.onHistoryChanged(renderHistory);
  ytAutoLikeStorage.onSettingsChanged(renderSettings);
  renderSettings();
  renderChannels();
  renderHistory();
  ytAutoLikeStorage.prunePictures().catch(() => {}); // next time
})();
