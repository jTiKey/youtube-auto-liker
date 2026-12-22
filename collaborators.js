// Runs in the page's own JS world (manifest: "world": "MAIN"), unlike the other
// content scripts. On videos with several channels ("X and 2 more") the owner
// row has no channel links; the channels are only in the data of YouTube's
// owner element, which the isolated world can't see.
//
// content.js dispatches READ_EVENT on document; this script synchronously
// writes [{ url, name }, …] as JSON to OWNERS_ATTR on the owner element, or
// removes the attribute if the video has a single channel. It uses no chrome.*
// APIs and changes nothing else.
(() => {
  'use strict';

  const READ_EVENT = 'yt-auto-like-read-owners';
  const OWNERS_ATTR = 'data-yt-auto-like-owners';
  const OWNER_SELECTOR = 'ytd-watch-metadata #owner ytd-video-owner-renderer';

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
})();
