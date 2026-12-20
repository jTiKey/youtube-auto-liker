(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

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

  function item(mainText, mainHref, subText, removeLabel, onRemove) {
    const li = document.createElement('li');
    const main = document.createElement('div');
    main.className = 'main';
    main.append(link(mainHref, mainText, mainText));
    const sub = document.createElement('div');
    sub.className = 'sub';
    sub.textContent = subText;
    main.append(sub);
    li.append(main, removeButton(removeLabel, onRemove));
    return li;
  }

  const relativeTime = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });
  function ago(timestamp) {
    const seconds = Math.round((timestamp - Date.now()) / 1000);
    const units = [['year', 31536000], ['month', 2592000], ['week', 604800],
      ['day', 86400], ['hour', 3600], ['minute', 60]];
    for (const [unit, size] of units) {
      if (Math.abs(seconds) >= size) return relativeTime.format(Math.round(seconds / size), unit);
    }
    return 'just now';
  }

  function showList(listId, emptyId, items) {
    $(listId).replaceChildren(...items);
    $(listId).hidden = items.length === 0;
    $(emptyId).hidden = items.length !== 0;
  }

  const countText = (n) => (n ? ` ${n}` : '');

  // ---- Channels -------------------------------------------------------------

  async function renderChannels() {
    const channels = await ytAutoLikeStorage.listChannels();
    showList('channels', 'channels-empty', channels.map((channel) => {
      const name = channel.name || channel.id;
      const handle = channel.id.startsWith('/@') ? channel.id.slice(1) : '';
      const sub = [
        handle && handle !== name ? handle : `Added ${ago(channel.addedAt)}`,
        channel.source === 'bell' ? 'via bell' : '',
      ].filter(Boolean).join(' · ');
      return item(
        name,
        `https://www.youtube.com${channel.id}/videos`,
        sub,
        `Stop auto-liking ${name}`,
        // The user's choice: the bell won't turn it back on.
        () => ytAutoLikeStorage.disableChannel(channel.id, { optOut: true })
      );
    }));
    $('channels-count').textContent = countText(channels.length);
  }

  // ---- History --------------------------------------------------------------

  // Only PAGE_SIZE rows are built at first; "Show more" adds the next page.
  // Storage can't return entries newest-first, so the full list is still read,
  // but building rows is what gets slow with a long history.
  const PAGE_SIZE = 10;
  let historyShown = PAGE_SIZE;

  async function renderHistory() {
    const videos = await ytAutoLikeStorage.listLikedVideos();
    const visible = videos.slice(0, historyShown);
    showList('history', 'history-empty', visible.map((video) => item(
      video.title || video.id,
      `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`,
      `${video.channelName || video.channelId || ''} · ${ago(video.likedAt)}`,
      'Remove from history',
      () => ytAutoLikeStorage.removeLikedVideo(video.id)
    )));
    $('history-count').textContent = countText(videos.length);
    $('history-footer').hidden = videos.length === 0;

    const remaining = videos.length - visible.length;
    $('show-more').hidden = remaining <= 0;
    $('show-more').textContent = `Show ${Math.min(PAGE_SIZE, remaining)} more`;

    delete $('clear-history').dataset.confirm;
    $('clear-history').textContent = 'Clear history';
  }

  $('show-more').addEventListener('click', () => {
    historyShown += PAGE_SIZE;
    renderHistory();
  });

  $('clear-history').addEventListener('click', async () => {
    if (!$('clear-history').dataset.confirm) {
      $('clear-history').dataset.confirm = '1';
      $('clear-history').textContent = 'Click again to clear';
      return;
    }
    await ytAutoLikeStorage.clearLikedVideos();
  });

  // ---- Settings -------------------------------------------------------------

  async function renderSettings() {
    const settings = await ytAutoLikeStorage.getSettings();
    $('setting-bell').checked = settings.bellAutoLike;
  }

  $('setting-bell').addEventListener('change', async () => {
    const input = $('setting-bell');
    try {
      await ytAutoLikeStorage.updateSettings({ bellAutoLike: input.checked });
    } catch (e) {
      input.checked = !input.checked; // not saved: show the real state
    }
  });

  $('show-tutorial').addEventListener('click', async () => {
    try {
      await ytAutoLikeStorage.resetTutorial();
      $('tutorial-status').textContent =
        'Done. It shows on any open YouTube video now, or on the next one you open.';
    } catch (e) {
      $('tutorial-status').textContent = `Couldn't reset the tutorial: ${e.message || e}`;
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
      setStatus(`Exported ${plural(data.channels.length, 'channel')} and ${plural(data.history.length, 'video')}.`, 'ok');
    } catch (e) {
      setStatus(`Export failed: ${e.message || e}`, 'error');
    }
  });

  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  $('replace').addEventListener('change', () => {
    delete $('import').dataset.confirm;
    $('import').textContent = 'Import from file…';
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
      $('import').textContent = 'Click again: this replaces your data';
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
    setStatus('Importing…');
    try {
      let raw;
      try {
        raw = JSON.parse(await file.text());
      } catch (e) {
        throw new Error('This file is not valid JSON.');
      }
      const parsed = ytAutoLikeStorage.parseExport(raw);
      const result = await ytAutoLikeStorage.importData(parsed, { replace });
      const skipped = result.channelsSkipped + result.historySkipped;
      setStatus(
        `${replace ? 'Replaced with' : 'Imported'} ${plural(result.channelsAdded, 'channel')} and ` +
        `${plural(result.historyAdded, 'video')}` +
        (skipped ? ` (${skipped} already here, kept as they were).` : '.') +
        (parsed.installId ? ` From install ${parsed.installId.slice(0, 8)}…` : ''),
        'ok'
      );
    } catch (e) {
      setStatus(e.message || String(e), 'error');
    } finally {
      $('import').disabled = false;
      delete $('import').dataset.confirm;
      $('import').textContent = 'Import from file…';
    }
  });

  $('copy-id').addEventListener('click', async () => {
    await navigator.clipboard.writeText($('install-id').textContent);
    $('copy-id').textContent = 'Copied';
    setTimeout(() => { $('copy-id').textContent = 'Copy'; }, 1500);
  });

  ytAutoLikeStorage.getInstallId().then((id) => { $('install-id').textContent = id; });

  if (params.get('tab') && tabs[params.get('tab')]) selectTab(params.get('tab'));
  if (params.get('replace') === '1') $('replace').checked = true;

  ytAutoLikeStorage.onChannelsChanged(renderChannels);
  ytAutoLikeStorage.onHistoryChanged(renderHistory);
  ytAutoLikeStorage.onSettingsChanged(renderSettings);
  renderSettings();
  renderChannels();
  renderHistory();
})();
