// Merging this browser's data with the copy in the user's Google Drive
// (background only; drive.js talks to Google, background.js decides when).
//
// The Drive copy is a map of records, one per channel, opt-out, liked video
// and setting, under the same keys as in storage.js (settings: "setting:<name>"):
//   key -> { at, v }           its value, and when it last changed
//   key -> { at, gone: true }  it was deleted then
// For each key the newest record wins. A record that is merely missing never
// means "deleted", so when two browsers upload at the same moment and one
// overwrites the other, the next sync puts everything back.
//
// chrome.storage.local:
//   "driveSync"   -> { email, lastSync?, error?: { code, detail? } } while connected
//   "driveStamps" -> { key: { at, gone?, v? } }  deletions, and change times
//                    that the entry itself doesn't tell
const ytAutoLikeSync = (() => {
  'use strict';

  const STATE_KEY = 'driveSync';
  const STAMPS_KEY = 'driveStamps';
  const SETTINGS_KEY = 'settings';
  const SETTING_PREFIX = 'setting:';
  const ENTRY_RE = /^(channel|bellOff|video):/;
  const DAY = 24 * 60 * 60 * 1000;
  const KEEP_DELETIONS = 180 * DAY; // a browser away for longer brings them back
  const SETTLE = 100; // ms for storage events to arrive, see sync()

  const { call, cleanRecord, DEFAULT_SETTINGS } = ytAutoLikeStorage;
  // A pause is about the moment, so it isn't synced.
  const SETTING_NAMES = Object.keys(DEFAULT_SETTINGS).filter((name) => name !== 'pausedUntil');
  const has = (object, key) => Object.prototype.hasOwnProperty.call(object, key);

  // JSON with sorted keys, to compare values.
  const stable = (value) => JSON.stringify(value, (_, v) => (v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v));

  const ownTime = (value) => (value && (value.addedAt || value.likedAt || value.at)) || 0;

  // One at a time: the stamps are read, changed and written back.
  let queue = Promise.resolve();
  function locked(task) {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  }

  async function getState() {
    return (await call('local', 'get', STATE_KEY))[STATE_KEY] || null;
  }
  const setState = (state) => call('local', 'set', { [STATE_KEY]: state });
  const getStamps = async () => (await call('local', 'get', STAMPS_KEY))[STAMPS_KEY] || {};

  // Starts over with an account: nothing is known about earlier deletions.
  const start = (email) => locked(async () => {
    const previous = await getState();
    if (previous && previous.email !== email) await call('local', 'remove', STAMPS_KEY);
    await setState({ ...(previous && previous.email === email ? previous : {}), email, error: undefined });
  });
  const stop = () => locked(() => call('local', 'remove', [STATE_KEY, STAMPS_KEY]));

  // ---- Local changes --------------------------------------------------------

  // For chrome.storage.onChanged: notes when things were deleted or changed.
  // Resolves to true if there is something to sync. Changes made by sync()
  // itself are recognised by the stamps it writes first.
  function trackChanges(changes, areaName) {
    const entries = Object.entries(changes).filter(([key]) => (key.startsWith('video:')
      ? areaName === 'local' : areaName === 'sync' && ENTRY_RE.test(key)));
    const settings = areaName === 'sync' ? changes[SETTINGS_KEY] : null;
    if (!entries.length && !settings) return Promise.resolve(false);

    const now = Date.now();
    return locked(async () => {
      if (!(await getState())) return false;
      const stamps = await getStamps();
      const before = stable(stamps);
      let touched = false;

      entries.forEach(([key, { oldValue, newValue }]) => {
        const stamp = stamps[key];
        if (!newValue) {
          if (stamp?.gone) return;
          stamps[key] = { at: now, gone: true };
        } else if (stamp) {
          if (!oldValue && !stamp.gone) return;
          if (ownTime(newValue) > stamp.at) delete stamps[key];
          // Added with an old date, from a backup or under a new handle.
          else if (stamp.gone) stamps[key] = { at: now };
        }
        touched = true;
      });

      if (settings) {
        const from = { ...DEFAULT_SETTINGS, ...settings.oldValue };
        const to = { ...DEFAULT_SETTINGS, ...settings.newValue };
        SETTING_NAMES.forEach((name) => {
          const key = SETTING_PREFIX + name;
          if (from[name] === to[name] || (stamps[key] && stamps[key].v === to[name])) return;
          stamps[key] = { at: now, v: to[name] };
          touched = true;
        });
      }
      if (stable(stamps) !== before) await call('local', 'set', { [STAMPS_KEY]: stamps });
      return touched;
    });
  }

  // ---- Records --------------------------------------------------------------

  function localRecords(data, settings, stamps) {
    const records = {};
    Object.entries(stamps).forEach(([key, { at, gone }]) => { if (gone) records[key] = { at, gone: true }; });
    Object.entries(data).forEach(([key, value]) => {
      const v = cleanRecord(key, value);
      if (!v) return;
      const at = ownTime(v);
      const stamp = stamps[key];
      if (stamp?.gone && stamp.at >= at) return; // deleted just now, or a sync was cut short
      records[key] = { at: Math.max(at, stamp?.at || 0), v };
    });
    SETTING_NAMES.forEach((name) => {
      const key = SETTING_PREFIX + name;
      // Changed before connecting, no one knows when: any later change wins.
      const at = stamps[key]?.at || (settings[name] === DEFAULT_SETTINGS[name] ? 0 : 1);
      if (at) records[key] = { at, v: settings[name] };
    });
    return records;
  }

  const isSetting = (key) => key.startsWith(SETTING_PREFIX);
  const isKnown = (key) => ENTRY_RE.test(key)
    || (isSetting(key) && SETTING_NAMES.includes(key.slice(SETTING_PREFIX.length)));

  // Checks records from Drive. Kinds this version doesn't know are kept as
  // they are, so an older version doesn't delete a newer one's data.
  function cleanRecords(raw) {
    const records = {};
    const now = Date.now();
    Object.entries(raw && typeof raw === 'object' ? raw : {}).forEach(([key, record]) => {
      if (!isKnown(key)) { records[key] = record; return; }
      if (!record || !Number.isFinite(record.at) || record.at <= 0) return;
      // A clock that was far ahead must not win forever.
      const at = record.at > now + DAY ? now : record.at;
      if (record.gone === true) {
        if (!isSetting(key)) records[key] = { at, gone: true };
      } else if (isSetting(key)) {
        if (typeof record.v === typeof DEFAULT_SETTINGS[key.slice(SETTING_PREFIX.length)]) records[key] = { at, v: record.v };
      } else {
        const v = cleanRecord(key, record.v);
        if (v) records[key] = { at, v };
      }
    });
    return records;
  }

  function newest(mine, theirs) {
    if (!mine || !theirs) return mine || theirs;
    if (mine.at !== theirs.at) return mine.at > theirs.at ? mine : theirs;
    if (!mine.gone !== !theirs.gone) return mine.gone ? theirs : mine;
    return mine.v?.cid && !theirs.v?.cid ? mine : theirs; // the ID was learned since
  }

  function merge(mine, theirs) {
    const merged = {};
    new Set([...Object.keys(mine), ...Object.keys(theirs)]).forEach((key) => {
      merged[key] = isKnown(key) ? newest(mine[key], theirs[key]) : theirs[key] || mine[key];
    });
    // A channel can't be both on and turned off: the later choice counts.
    Object.keys(merged).filter((key) => key.startsWith('channel:')).forEach((key) => {
      const offKey = key.replace('channel:', 'bellOff:');
      const [on, off] = [merged[key], merged[offKey]];
      if (!off || on.gone || off.gone) return;
      if (on.at >= off.at) merged[offKey] = { at: on.at, gone: true };
      else merged[key] = { at: off.at, gone: true };
    });
    return merged;
  }

  function withoutOldDeletions(records) {
    const oldest = Date.now() - KEEP_DELETIONS;
    return Object.fromEntries(Object.entries(records)
      .filter(([key, record]) => !isKnown(key) || !record.gone || record.at > oldest));
  }

  // ---- Sync -----------------------------------------------------------------

  // Saves the merged records in this browser. Returns an error code if the
  // channels didn't fit.
  async function apply(merged, data, settings, stamps) {
    const nextStamps = {};
    const put = { sync: {}, local: {} };
    const drop = { sync: [], local: [] };
    const patch = {};
    Object.entries(merged).filter(([key]) => isKnown(key)).forEach(([key, { at, gone, v }]) => {
      if (isSetting(key)) {
        const name = key.slice(SETTING_PREFIX.length);
        nextStamps[key] = { at, v };
        if (settings[name] !== v) patch[name] = v;
        return;
      }
      const area = key.startsWith('video:') ? 'local' : 'sync';
      if (gone) {
        nextStamps[key] = { at, gone: true };
        if (has(data, key)) drop[area].push(key);
      } else {
        if (at !== ownTime(v)) nextStamps[key] = { at };
        if (!has(data, key) || stable(cleanRecord(key, data[key])) !== stable(v)) put[area][key] = v;
      }
    });
    // Added after `data` was read: for the next sync.
    Object.entries(stamps).forEach(([key, stamp]) => {
      if (ENTRY_RE.test(key) && !stamp.gone && !has(data, key)) nextStamps[key] = stamp;
    });

    await call('local', 'set', { [STAMPS_KEY]: withoutOldDeletions(nextStamps) });
    for (const area of ['local', 'sync']) {
      if (drop[area].length) await call(area, 'remove', drop[area]);
    }
    if (Object.keys(put.local).length) await call('local', 'set', put.local);
    try {
      if (Object.keys(patch).length) await ytAutoLikeStorage.updateSettings(patch);
      if (Object.keys(put.sync).length) await call('sync', 'set', put.sync);
    } catch (e) {
      return 'channels';
    }
    return null;
  }

  // drive: { load() -> { records, outdated } or null if there's no copy yet;
  // save(records) }. outdated: save even if nothing changed.
  // Returns null, or the code of a problem that didn't stop the sync.
  async function sync(drive) {
    const copy = await drive.load();
    const theirs = cleanRecords(copy?.records);
    const [syncData, localData, settings] = await Promise.all([
      call('sync', 'get', null), call('local', 'get', null), ytAutoLikeStorage.getSettings(),
    ]);
    const data = Object.fromEntries(Object.entries({ ...syncData, ...localData }).filter(([key]) => ENTRY_RE.test(key)));
    // Something deleted just before that: let trackChanges() hear about it.
    await new Promise((resolve) => { setTimeout(resolve, SETTLE); });

    const { merged, problem } = await locked(async () => {
      if (!(await getState())) return {}; // disconnected in the meantime
      const stamps = await getStamps();
      const all = merge(localRecords(data, settings, stamps), theirs);
      return { problem: await apply(all, data, settings, stamps), merged: withoutOldDeletions(all) };
    });
    if (merged && (!copy || copy.outdated || stable(merged) !== stable(copy.records))) await drive.save(merged);
    return problem || null;
  }

  return { getState, setState, start, stop, trackChanges, sync, merge, cleanRecords };
})();
