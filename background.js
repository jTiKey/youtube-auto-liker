// Google Drive sync, for users who connected it in the popup: runs it a minute
// after a change, every hour and when the browser starts. Does nothing else.
// Chrome loads only this file (as a service worker); Firefox loads all of them,
// as listed in manifest.json.
if (typeof importScripts === 'function') importScripts('storage.js', 'sync.js', 'drive.js');

(() => {
  'use strict';

  const SOON = 'drive-soon';
  const HOURLY = 'drive-hourly';
  let running = null;

  function syncNow() {
    running ||= (async () => {
      const state = await ytAutoLikeSync.getState();
      if (!state) return;
      let error;
      try {
        const code = await ytAutoLikeSync.sync(ytAutoLikeDrive.open(state.email));
        if (code) error = { code };
      } catch (e) {
        error = { code: e.code || 'other', detail: e.detail || String(e.message || e) };
      }
      if (!(await ytAutoLikeSync.getState())) return; // disconnected in the meantime
      const done = !error || error.code === 'channels';
      await ytAutoLikeSync.setState({ ...state, error, lastSync: done ? Date.now() : state.lastSync });
    })().finally(() => { running = null; });
    return running;
  }

  // Not while the user has to sign in again: only they can fix that.
  async function syncIfPossible() {
    const state = await ytAutoLikeSync.getState();
    if (state && state.error?.code !== 'auth') await syncNow();
  }

  async function connect() {
    const previous = await ytAutoLikeSync.getState();
    await ytAutoLikeDrive.signIn({ interactive: true, email: previous?.email });
    const email = await ytAutoLikeDrive.getEmail();
    await running;
    await ytAutoLikeSync.start(email);
    chrome.alarms.create(HOURLY, { periodInMinutes: 60 });
    await syncNow();
  }

  async function disconnect({ deleteCopy }) {
    const state = await ytAutoLikeSync.getState();
    await running;
    if (state && deleteCopy) await ytAutoLikeDrive.deleteAll(state.email);
    await ytAutoLikeSync.stop();
    await ytAutoLikeDrive.signOut();
    chrome.alarms.clear(SOON);
    chrome.alarms.clear(HOURLY);
  }

  const ACTIONS = { 'drive-status': () => {}, 'drive-connect': connect, 'drive-sync': syncNow, 'drive-disconnect': disconnect };

  // From the popup only. Answers { available, state, error? }.
  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    const action = ACTIONS[message?.type];
    if (!action || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false;
    (async () => {
      let error;
      try {
        if (ytAutoLikeDrive.available) await action(message);
      } catch (e) {
        error = { code: e.code || 'other', detail: e.detail || String(e.message || e) };
      }
      sendResponse({ available: ytAutoLikeDrive.available, state: await ytAutoLikeSync.getState(), error });
    })();
    return true; // answers later
  });

  chrome.storage.onChanged.addListener(async (changes, areaName) => {
    if (!(await ytAutoLikeSync.trackChanges(changes, areaName))) return;
    if (!(await chrome.alarms.get(SOON))) chrome.alarms.create(SOON, { delayInMinutes: 1 });
  });

  chrome.alarms.onAlarm.addListener(({ name }) => { if (name === SOON || name === HOURLY) syncIfPossible(); });

  async function resume() {
    if (!(await ytAutoLikeSync.getState())) return;
    chrome.alarms.create(HOURLY, { periodInMinutes: 60 });
    await syncIfPossible();
  }
  chrome.runtime.onStartup.addListener(resume);
  chrome.runtime.onInstalled.addListener(resume);
})();
