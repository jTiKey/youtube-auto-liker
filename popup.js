(() => {
  'use strict';

  const $ = (id) => document.getElementById(id);

  // ---- Tabs -----------------------------------------------------------------

  const tabs = { channels: $('tab-channels'), history: $('tab-history') };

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
      return item(
        name,
        `https://www.youtube.com${channel.id}/videos`,
        handle && handle !== name ? handle : `Added ${ago(channel.addedAt)}`,
        `Stop auto-liking ${name}`,
        () => ytAutoLikeStorage.disableChannel(channel.id)
      );
    }));
    $('channels-count').textContent = countText(channels.length);
  }

  // ---- History --------------------------------------------------------------

  async function renderHistory() {
    const videos = await ytAutoLikeStorage.listLikedVideos();
    showList('history', 'history-empty', videos.map((video) => item(
      video.title || video.id,
      `https://www.youtube.com/watch?v=${encodeURIComponent(video.id)}`,
      `${video.channelName || video.channelId || ''} · ${ago(video.likedAt)}`,
      'Remove from history',
      () => ytAutoLikeStorage.removeLikedVideo(video.id)
    )));
    $('history-count').textContent = countText(videos.length);
    $('history-footer').hidden = videos.length === 0;
    delete $('clear-history').dataset.confirm;
    $('clear-history').textContent = 'Clear history';
  }

  $('clear-history').addEventListener('click', async () => {
    if (!$('clear-history').dataset.confirm) {
      $('clear-history').dataset.confirm = '1';
      $('clear-history').textContent = 'Click again to clear';
      return;
    }
    await ytAutoLikeStorage.clearLikedVideos();
  });

  ytAutoLikeStorage.onChannelsChanged(renderChannels);
  ytAutoLikeStorage.onHistoryChanged(renderHistory);
  renderChannels();
  renderHistory();
})();
