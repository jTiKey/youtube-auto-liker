// Runs in the page's own JS world (manifest: "world": "MAIN"), unlike the other
// content scripts. On videos with several channels ("X and 2 more") the owner
// row has no channel links; the channels are only in the data of YouTube's
// owner element, which the isolated world can't see.
//
// The bell: its label is in YouTube's language, but the data has the label of
// every bell state, so the state can be told in any language.
//
// content.js dispatches READ_EVENT on document; this script synchronously
// writes [{ url, name }, …] as JSON to OWNERS_ATTR on the owner element, or
// removes the attribute if the video has a single channel. On READ_BELL_EVENT
// it sets BELL_ATTR on the bell buttons to "all" or "other", or removes it if
// the state is unknown. It uses no chrome.* APIs and changes nothing else.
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
      return url && { url, name: String(row.title?.content || '') };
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
