// Runs in the page's own JS world (manifest: "world": "MAIN"), unlike the other
// content scripts. On videos with several channels ("X and 2 more") the owner
// row has no channel links; the channels are only in the data of YouTube's
// owner element, which the isolated world can't see.
//
// The bell: its label is in YouTube's language, but the data has the label of
// every bell state, so the state can be told in any language.
//
// The player: which video is loaded, its length and whether it's live; and
// the permanent ID ("UC…") of the channel, which stays when a handle changes.
//
// content.js dispatches READ_EVENT on document; this script synchronously
// writes [{ url, name, cid?, picture? }, …] as JSON to OWNERS_ATTR on the owner element, or
// removes the attribute if the video has a single channel. On READ_BELL_EVENT
// it sets BELL_ATTR on the bell buttons to "all" or "other", or removes it if
// the state is unknown. The other events write JSON to an attribute the same
// way, and remove it when there is nothing to tell. It uses no chrome.* APIs and changes nothing else.
(() => {
  'use strict';

  const READ_EVENT = 'yt-auto-like-read-owners';
  const OWNERS_ATTR = 'data-yt-auto-like-owners';
  const OWNER_SELECTOR = 'ytd-watch-metadata #owner ytd-video-owner-renderer';

  const READ_BELL_EVENT = 'yt-auto-like-read-bell';
  const BELL_ATTR = 'data-yt-auto-like-bell-state';
  const WATCH_BELL_SELECTOR = 'ytd-watch-metadata #notification-preference-button';
  const CHANNEL_SELECTOR = 'ytd-browse[page-subtype="channels"]:not([hidden])';

  // Every value stored under `key` anywhere inside `node`.
  function findAll(node, key, found = []) {
    if (!node || typeof node !== 'object') return found;
    Object.keys(node).forEach((k) => {
      if (k === key) found.push(node[k]);
      else findAll(node[k], key, found);
    });
    return found;
  }

  // { picture } with the address of a channel's picture, from a list of its
  // sizes, or {}.
  function pictureOf(sizes) {
    const url = Array.isArray(sizes) && sizes[0]?.url;
    return typeof url === 'string' ? { picture: url } : {};
  }

  // The rows of the "Collaborators" dialog; the video's own channel is first.
  function readOwners(data) {
    const dialog = data?.navigationEndpoint?.showDialogCommand?.panelLoadingStrategy
      ?.inlineContent?.dialogViewModel;
    const items = dialog?.customContent?.listViewModel?.listItems;
    if (!Array.isArray(items)) return [];
    return items.map((item) => {
      const row = item?.listItemViewModel;
      const urls = findAll(row, 'canonicalBaseUrl').filter((url) => typeof url === 'string');
      // Prefer "/@handle", which regular videos link to, over "/channel/UC…".
      const url = urls.find((u) => u.startsWith('/@')) || urls.find((u) => u.startsWith('/channel/'));
      const cid = (urls.find((u) => u.startsWith('/channel/UC')) || '').slice('/channel/'.length);
      return url && { url, name: String(row.title?.content || ''), ...(cid ? { cid } : {}), ...pictureOf(findAll(row?.leadingAccessory, 'sources')[0]) };
    }).filter(Boolean);
  }

  document.addEventListener(READ_EVENT, () => {
    const owner = document.querySelector(OWNER_SELECTOR);
    if (!owner) return;
    let owners = [];
    try {
      owners = readOwners(owner.data || owner.polymerController?.data);
    } catch (e) { /* unexpected data: treat as a regular video */ }
    if (owners.length) owner.setAttribute(OWNERS_ATTR, JSON.stringify(owners));
    else owner.removeAttribute(OWNERS_ATTR);
  });

  const dataOf = (el) => el?.data || el?.polymerController?.data;

  // Writes read()'s result as JSON to an attribute of `el`.
  function writeJson(el, attribute, read) {
    if (!el) return;
    let value = null;
    try {
      value = read();
    } catch (e) { /* unexpected data: nothing to tell */ }
    const json = value && JSON.stringify(value);
    if (!json) el.removeAttribute(attribute);
    else if (el.getAttribute(attribute) !== json) el.setAttribute(attribute, json);
  }

  // { url, cid, picture? } of the channel of a regular video, from the same data as its
  // link, and of the channel page that's open.
  const READ_CHANNEL_EVENT = 'yt-auto-like-read-channel';
  const CHANNEL_ATTR = 'data-yt-auto-like-channel';
  document.addEventListener(READ_CHANNEL_EVENT, () => {
    const owner = document.querySelector(OWNER_SELECTOR);
    writeJson(owner, CHANNEL_ATTR, () => {
      const endpoint = dataOf(owner)?.navigationEndpoint?.browseEndpoint;
      return endpoint?.browseId && endpoint.canonicalBaseUrl
        && { url: endpoint.canonicalBaseUrl, cid: endpoint.browseId, ...pictureOf(dataOf(owner).thumbnail?.thumbnails) };
    });
    const page = document.querySelector(CHANNEL_SELECTOR);
    writeJson(page, CHANNEL_ATTR, () => {
      const about = dataOf(page)?.metadata?.channelMetadataRenderer;
      const url = (about?.vanityChannelUrl || '').replace(/^https?:\/\/(www\.)?youtube\.com/, '');
      return about?.externalId && url && { url: decodeURIComponent(url), cid: about.externalId, ...pictureOf(about.avatar?.thumbnails) };
    });
  });

  // { id, title, author, cid, length, isLive } of the video in the player. On
  // Shorts also buttonId: the video the like button on screen belongs to, which
  // is the previous Short's for a moment after scrolling. Written to <html>. Live streams report a made-up length, so it's 0 for them.
  function shortButtonId(player) {
    const bar = player.closest(SHORT_SELECTOR)?.querySelector('reel-action-bar-view-model');
    return findAll(dataOf(bar)?.buttonViewModels, 'videoId').find((id) => typeof id === 'string');
  }

  const SHORT_SELECTOR = 'ytd-reel-video-renderer-cow, ytd-reel-video-renderer';
  const READ_PLAYER_EVENT = 'yt-auto-like-read-player';
  const PLAYER_ATTR = 'data-yt-auto-like-player';
  document.addEventListener(READ_PLAYER_EVENT, () => {
    writeJson(document.documentElement, PLAYER_ATTR, () => {
      const isShort = window.location.pathname.startsWith('/shorts/');
      const player = document.getElementById(isShort ? 'shorts-player' : 'movie_player');
      const video = player?.getPlayerResponse?.()?.videoDetails;
      if (!video?.videoId) return null;
      const isLive = !!video.isLive;
      return {
        id: video.videoId,
        title: String(video.title || ''),
        author: String(video.author || ''),
        cid: String(video.channelId || ''),
        length: isLive ? 0 : Number(video.lengthSeconds) || 0,
        isLive,
        ...(isShort ? { buttonId: shortButtonId(player) } : {}),
      };
    });
  });

  // [{ url, cid, name, bell, picture? }] of the subscriptions page, for bulk.js.
  const READ_SUBSCRIPTIONS_EVENT = 'yt-auto-like-read-subscriptions';
  const SUBSCRIPTIONS_ATTR = 'data-yt-auto-like-subscriptions';
  const SUBSCRIPTIONS_SELECTOR = 'ytd-browse[page-subtype="subscriptions-channels"]:not([hidden])';
  document.addEventListener(READ_SUBSCRIPTIONS_EVENT, () => {
    const page = document.querySelector(SUBSCRIPTIONS_SELECTOR);
    writeJson(page, SUBSCRIPTIONS_ATTR, () => [...page.querySelectorAll('ytd-channel-renderer')].map((el) => {
      const data = dataOf(el);
      if (!data?.channelId) return null;
      const button = data.subscribeButton?.subscribeButtonRenderer;
      const bell = button?.notificationPreferenceButton?.subscriptionNotificationToggleButtonRenderer;
      const state = (bell?.states || []).find(({ stateId }) => stateId === bell.currentStateId);
      return {
        url: data.navigationEndpoint?.browseEndpoint?.canonicalBaseUrl || `/channel/${data.channelId}`,
        cid: data.channelId,
        name: String(data.title?.simpleText || ''),
        bell: state?.state?.buttonRenderer?.icon?.iconType === 'NOTIFICATIONS_ACTIVE',
        ...pictureOf(data.thumbnail?.thumbnails),
      };
    }).filter(Boolean));
  });

  // { all, others } with YouTube's labels for the bell states, or null.
  function watchBellLabels(bell) {
    const renderer = bell.querySelector('ytd-subscription-notification-toggle-button-renderer-next');
    const states = dataOf(renderer)?.states;
    if (!Array.isArray(states)) return null;
    const labels = { all: null, others: [] };
    states.forEach(({ state }) => {
      const button = state?.buttonRenderer;
      const label = button?.accessibility?.label || button?.accessibilityData?.accessibilityData?.label;
      if (button?.icon?.iconType === 'NOTIFICATIONS_ACTIVE') labels.all = label;
      else labels.others.push(label);
    });
    return labels;
  }

  function channelBellLabels(page) {
    const actions = dataOf(page)?.header?.pageHeaderRenderer?.content?.pageHeaderViewModel?.actions;
    const labels = findAll(actions, 'bellAccessibilityData')[0];
    if (!labels) return null;
    return { all: labels.allLabel, others: [labels.occasionalLabel, labels.offLabel, labels.disabledLabel] };
  }

  // "all", "other", or null if the label isn't one of the bell's (another
  // button, or data that is still the previous channel's).
  function bellState(label, labels) {
    if (!label) return null;
    if (labels) {
      const isAll = label === labels.all;
      const isOther = labels.others.includes(label);
      if (isAll !== isOther) return isAll ? 'all' : 'other';
    }
    // No usable data: YouTube in English can still be read from the label.
    if (!label.startsWith('Current setting is ')) return null;
    return label.startsWith('Current setting is all notifications') ? 'all' : 'other';
  }

  function markBells(root, buttonSelector, readLabels) {
    if (!root) return;
    let labels = null;
    try {
      labels = readLabels(root);
    } catch (e) { /* unexpected data: only English works */ }
    root.querySelectorAll(buttonSelector).forEach((button) => {
      const state = bellState(button.getAttribute('aria-label'), labels);
      if (state === button.getAttribute(BELL_ATTR)) return;
      if (state) button.setAttribute(BELL_ATTR, state);
      else button.removeAttribute(BELL_ATTR);
    });
  }

  document.addEventListener(READ_BELL_EVENT, () => {
    markBells(document.querySelector(WATCH_BELL_SELECTOR), 'button', watchBellLabels);
    markBells(document.querySelector(CHANNEL_SELECTOR), 'yt-page-header-view-model button', channelBellLabels);
  });
})();
