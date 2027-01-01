// Google sign-in and the one file this extension keeps in the user's Google
// Drive (background only). The file is in the hidden folder Drive has for each
// app; the "drive.appdata" permission gives access to nothing else.
//
// Errors have a `code` the popup has a text for: auth, cancelled, network,
// full, newer, other.
const ytAutoLikeDrive = (() => {
  'use strict';

  // OAuth client ID ("Web application") from the Google Cloud console, see
  // README.md. It's not a secret. While it's empty, the popup doesn't offer sync.
  const CLIENT_ID = '232332234262-uu5hr023skckat69j2lsl16qvgp5uffe.apps.googleusercontent.com';

  const SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
  const API = 'https://www.googleapis.com/drive/v3';
  const UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files';
  const FILE_NAME = 'youtube-auto-like.json';
  const FORMAT = 1;
  const TOKEN_KEY = 'driveToken'; // storage.session: in memory only
  const { call } = ytAutoLikeStorage;

  function failure(code, detail) {
    return Object.assign(new Error(detail || code), { code, detail });
  }

  // ---- Sign-in --------------------------------------------------------------

  // Google doesn't accept Firefox's own redirect address, but does accept
  // this one, which Firefox handles itself.
  function redirectUrl() {
    const url = chrome.identity.getRedirectURL();
    const { hostname } = new URL(url);
    return hostname.endsWith('.extensions.allizom.org')
      ? `http://127.0.0.1/mozoauth2/${hostname.split('.')[0]}` : url;
  }

  // Gets an access token, valid for about an hour. interactive: may show
  // Google's window; otherwise it only works while the user is signed in.
  async function signIn({ interactive, email }) {
    const state = crypto.randomUUID();
    const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    url.search = new URLSearchParams({
      client_id: CLIENT_ID,
      redirect_uri: redirectUrl(),
      response_type: 'token',
      scope: SCOPE,
      state,
      ...(email ? { login_hint: email } : {}),
      ...(!interactive ? { prompt: 'none' } : !email ? { prompt: 'select_account' } : {}),
    });
    let answer;
    try {
      answer = await chrome.identity.launchWebAuthFlow({ url: url.href, interactive });
    } catch (e) {
      if (interactive) throw failure('cancelled');
      throw failure(/interaction/i.test(e.message) ? 'auth' : 'network');
    }
    const params = new URLSearchParams(new URL(answer).hash.slice(1));
    const token = params.get('access_token');
    if (!token || params.get('state') !== state || !(params.get('scope') || SCOPE).split(' ').includes(SCOPE)) {
      throw failure(interactive ? 'cancelled' : 'auth');
    }
    const expires = Date.now() + (Number(params.get('expires_in')) || 3600) * 1000;
    await call('session', 'set', { [TOKEN_KEY]: { token, expires } });
    return token;
  }

  const signOut = () => call('session', 'remove', TOKEN_KEY);

  async function getToken(email) {
    const saved = (await call('session', 'get', TOKEN_KEY))[TOKEN_KEY];
    if (saved && saved.expires > Date.now() + 60000) return saved.token;
    return signIn({ interactive: false, email });
  }

  // ---- Requests -------------------------------------------------------------

  async function request(email, url, options = {}, retry = true) {
    const token = await getToken(email);
    let response;
    try {
      response = await fetch(url, {
        ...options, cache: 'no-store', headers: { ...options.headers, Authorization: `Bearer ${token}` },
      });
    } catch (e) {
      throw failure('network');
    }
    if (response.ok) return response;
    if (response.status === 401) {
      await signOut();
      if (retry) return request(email, url, options, false);
      throw failure('auth');
    }
    const body = await response.text().catch(() => '');
    if (/storageQuotaExceeded/.test(body)) throw failure('full');
    if (response.status === 429 || response.status >= 500 || /rateLimitExceeded/i.test(body)) throw failure('network');
    throw failure('other', `Google Drive ${response.status}`);
  }

  async function getEmail() {
    const response = await request('', `${API}/about?fields=user(emailAddress)`);
    return (await response.json()).user?.emailAddress || '';
  }

  async function listFiles(email) {
    const query = new URLSearchParams({
      spaces: 'appDataFolder', q: `name = '${FILE_NAME}'`, orderBy: 'createdTime', fields: 'files(id)',
    });
    return (await (await request(email, `${API}/files?${query}`)).json()).files || [];
  }

  async function readFile(email, id) {
    const text = await (await request(email, `${API}/files/${id}?alt=media`)).text();
    let content;
    try {
      content = JSON.parse(text);
    } catch (e) {
      return {}; // damaged: written again from this browser's data
    }
    if (content?.format > FORMAT) throw failure('newer');
    return content?.records || {};
  }

  const remove = (email, id) => request(email, `${API}/files/${id}`, { method: 'DELETE' });

  // The load() and save() that ytAutoLikeSync.sync() needs.
  function open(email) {
    let files = [];
    return {
      async load() {
        files = await listFiles(email);
        if (!files.length) return null;
        let records = await readFile(email, files[0].id);
        // Two browsers that connected at the same moment each made a file.
        for (const { id } of files.slice(1)) {
          const more = ytAutoLikeSync.cleanRecords(await readFile(email, id));
          records = ytAutoLikeSync.merge(ytAutoLikeSync.cleanRecords(records), more);
        }
        return { records, outdated: files.length > 1 };
      },
      async save(records) {
        const content = JSON.stringify({ app: 'youtube-auto-like', format: FORMAT, records });
        if (files.length) {
          await request(email, `${UPLOAD}/${files[0].id}?uploadType=media`, {
            method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: content,
          });
          for (const { id } of files.slice(1)) await remove(email, id);
          return;
        }
        const boundary = crypto.randomUUID();
        const metadata = JSON.stringify({ name: FILE_NAME, parents: ['appDataFolder'] });
        const part = (json) => `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${json}\r\n`;
        await request(email, `${UPLOAD}?uploadType=multipart`, {
          method: 'POST',
          headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
          body: `${part(metadata)}${part(content)}--${boundary}--`,
        });
      },
    };
  }

  async function deleteAll(email) {
    for (const { id } of await listFiles(email)) await remove(email, id);
  }

  return { available: !!CLIENT_ID, signIn, signOut, getEmail, open, deleteAll };
})();
