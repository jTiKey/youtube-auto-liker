# YouTube Auto-Like Extension

## Overview
This extension likes YouTube videos for you from the channels you choose. Click the heart next to the like button to turn auto-like on for a channel. From then on, **when you open one of that channel's videos**, it is liked for you.

**It only works on videos you actually open.** Nothing is liked in the background: the extension doesn't watch for new uploads and never likes videos you haven't opened. It simply clicks the like button for you on the video page you're viewing, the same as you would.

## Features
- **Heart segment:** a heart with a play triangle, joined to the left of YouTube's like/dislike pill, toggles auto-like for the channel. It's an outline when off and a solid gold heart when on. Turning it on also likes the current video.
- **Channel pages:** an "Auto-like" button next to Subscribe does the same for the channel you're viewing (it reads "Auto-liking" with a gold ring when on).
- A gold ring around the like pill shows the channel is auto-liked.
- **When to like:** right away (the default), after 30 seconds, 1 minute or 5 minutes, after half the video, or near the end. Only playing time counts, not ads, pauses or skipped parts. Turning a channel on with the heart, or setting its bell to "All", still likes the video right away.
- **Shorts** from your channels are liked too. There is no heart on Shorts; turn channels on from a video, the channel page or your subscriptions. Can be turned off in **Settings**.
- **Add from subscriptions:** the button in the popup's **Channels** tab opens YouTube's list of your subscriptions with a checklist, to turn many channels on or off at once, including all with the bell on "All".
- **Skip** live streams, or videos under 1, 3 or 10 minutes.
- **Pause** for an hour, 24 hours or until you resume.
- **Search** in the Channels and History tabs, shown once there are more than 10 entries.
- **History:** every video the extension likes is recorded (title, channel, time). The like button is gold for any video in the history, including when you come back to it later. Videos you liked yourself keep YouTube's normal look.
- If you unlike an auto-liked video, the extension remembers and won't like it again.
- The toolbar popup has four tabs: **Channels** (remove channels), **History** (open, remove or clear liked videos), **Backup** and **Settings**.
- **Backup:** export your channels, history and settings to a JSON file, and import it again on another browser or after reinstalling. Importing merges by default (adds what's missing, keeps what you have); tick "Replace" to swap your data for the file's instead. Imported files are validated, and anything that doesn't look like a channel or video ID is dropped.
- **Google Drive sync** (optional, in the Backup tab): keeps channels, history and settings the same in all your browsers, through a hidden file in your own Google Drive. For each entry the newest change wins, and deletions carry over. It's only offered once a client ID is set, see [Google Drive setup](#google-drive-setup).
- **Install ID:** each install gets a random ID (shown on the Backup tab). It's written into exports so you can tell which browser a backup came from. It's never sent anywhere.
- Your channel list is saved with `chrome.storage.sync`, so it follows your Chrome profile. The history is kept in `chrome.storage.local` on this device (sync storage is too small for it).
- Works when moving between videos inside YouTube, without a page reload.
- Has a short tutorial: after installing, a glowing **i** sits on the heart button until you've opened the tutorial and closed it. **Settings → Tutorial → Show again** brings the **i** back (handy for testing), on any open video tab right away, or on the next video you open.
- **Bell channels:** when a channel's notification bell is set to "All", auto-like is turned on for that channel (on its video and channel pages), and the video you're watching is liked. If you turn a channel off yourself (heart, channel button or popup), the bell won't turn it back on, unless you set the bell to "All" again. While the bell is the reason auto-like is on, the bell button (on channel pages, the Subscribed button) gets the same gold ring as the heart, with a tooltip explaining why. Channels added this way are marked "via bell" in the popup. On by default; turn it off in the popup's **Settings** tab.

## Permissions
- **`storage`**: Saves your list of auto-liked channels, the history of videos the extension liked, the random install ID, and remembers that you've seen the tutorial.
- **`identity`** and **`alarms`**: Only for Google Drive sync, if you connect it: signing in with Google, and syncing every hour and a minute after a change.

The content scripts run only on `https://www.youtube.com/*` pages.

## Limitations
- Channels are saved by their URL (usually the `@handle`) together with YouTube's permanent channel ID, so auto-like stays on when a handle changes. Channels saved by an older version get their ID the next time you open one of their videos or their page; if the handle changes before that, turn auto-like on again.
- For live streams, "half the video" and "near the end" mean one minute of watching, as they have no length.
- On videos with several channels (collaborations), the video is liked if any of them is on. The heart controls the channel that's on, or the video's own channel if none is; hover it to see which. The bell is ignored on these videos.
- The bell's state is read by comparing its label with the labels in YouTube's own page data, so it works in every language. If YouTube changes that data, the bell only works with YouTube in English until `collaborators.js` is updated. The heart doesn't depend on it.
- YouTube changes its markup from time to time; if auto-liking stops working, the selectors in `content.js` and `toggle.js` may need updating. The joined-pill look relies on YouTube's current pill shape; if YouTube restyles it, the seam may look off while everything keeps working.

## Installation
1. Clone the repository:
   ```bash
   git clone https://github.com/jTiKey/youtube-auto-liker.git
   ```
2. Navigate to the project directory:
   ```bash
   cd youtube-auto-liker
   ```
3. Load the extension in your browser:
   - Open the Extensions page in your browser.
   - Enable "Developer mode".
   - Click "Load unpacked" and select the project directory.

## Support
The extension is free and has no ads. If it's useful to you, you can support it on [Ko-fi](https://ko-fi.com/slava_k) (the cup icon at the top of the popup, or the button in its **Settings** tab).

## Usage
1. Open a YouTube video.
2. Click the heart on the left of the like button. It turns gold, the video is liked, and a gold ring appears around the like button.
3. From now on, every video from that channel is liked when you open it.
4. Click the extension's toolbar icon to see or remove your channels.

## Development
### File Structure
- `manifest.json`: Extension manifest (Manifest V3).
- `storage.js`: Saved channels and settings (`chrome.storage.sync`), history and install ID (`chrome.storage.local`), and export/import, shared by the content scripts and the popup.
- `background.js`: Decides when to sync with Google Drive and answers the popup. Does nothing unless Drive is connected.
- `sync.js`: Merges this browser's data with the Drive copy, and keeps track of deletions.
- `drive.js`: Google sign-in and the file in Google Drive.
- `toggle.js`: The heart segment joined to YouTube's like pill (with the gold ring shown while a channel is on), and the "Auto-like" button next to Subscribe on channel pages.
- `tutorial.js`: The first-run tutorial overlay.
- `collaborators.js`: Runs in the page's own JS world and reads the list of channels on videos with several collaborators, which YouTube doesn't put in links, the state of the notification bell in any language, the player's video details (length, live), permanent channel IDs, and the list on the subscriptions page.
- `content.js`: Main content script. Listens for YouTube's `yt-navigate-finish` event, identifies the current video's channel, adds the toggle, likes the video if the channel is on (or, with the bell setting on, if the bell is set to "All"), and colors the like button.
- `bulk.js`: The checklist on YouTube's subscriptions page (`/feed/channels`).
- `popup.html` / `popup.js`: Toolbar popup with the channel list, history and backup. Importing opens the same page in a tab (`popup.html?full=1&tab=backup`), because the file picker would close the popup.

### Tests
Unit tests use Node's built-in test runner (Node 20 or newer) and [jsdom](https://github.com/jsdom/jsdom):
```bash
npm install
npm test
```
- `test/storage.test.js`: channels, settings, history, install ID, and export/import (validation, merge, replace, round trip).
- `test/sync.test.js`: Google Drive sync between several browsers, with a fake Google: merging, deletions, sign-in and errors.
- `test/content.test.js`: the liking logic on a fake watch page: which videos get liked, the history and gold state, turning channels on/off, the timer, Shorts, skipping and pausing, SPA navigation, the bell option and the channel page.
- `test/bulk.test.js`: the checklist on the subscriptions page.
- `test/toggle.test.js`, `test/tutorial.test.js`, `test/popup.test.js`: the heart and channel-page buttons, the first-run tutorial, and the popup's tabs, paging and backup.
- `test/helpers/`: an in-memory fake of `chrome.storage`, and a loader that runs the extension's files in jsdom the way Chrome runs content scripts.

The tests use simplified copies of YouTube's markup, so they don't catch YouTube changing its pages. Check that in the browser.

### Google Drive setup
Sync needs an OAuth client ID. Until there is one in `drive.js`, the popup doesn't show it.
1. In the [Google Cloud console](https://console.cloud.google.com/), create a project and enable the **Google Drive API**.
2. Set up the OAuth consent screen: audience **External**, scope `https://www.googleapis.com/auth/drive.appdata` (non-sensitive), and the privacy policy link. While it's in testing, add your own account as a test user; publish it before releasing.
3. Create an OAuth client ID of type **Web application** with these authorized redirect URIs:
   - `https://<extension ID>.chromiumapp.org/` for each ID: the one in the Chrome Web Store, and the one `chrome://extensions` shows for your unpacked copy (and the Edge one, if published there).
   - For Firefox, `http://127.0.0.1/mozoauth2/<subdomain>`, where the subdomain is the first part of what `browser.identity.getRedirectURL()` returns in the extension's console.
4. Put the client ID in `CLIENT_ID` at the top of `drive.js`. It isn't secret; the client secret isn't used and must not be added.

### Packaging
```bash
npm run pack
```
This writes `dist/youtube-auto-like-<version>.zip` with only the files the extension uses (taken from `manifest.json` and the scripts `popup.html` loads). Tests, `node_modules`, docs and git files are left out. Upload the zip to the Chrome Web Store as it is. Bump `version` in `manifest.json` before each upload.

### Store images
```bash
npm run screenshots
```
This renders `store/shots.html` and `store/promo.html` in headless Chrome or Edge and writes the images for every language to `store/screenshots/<language>/` (not in git), plus the landing page's copies of the English ones in `docs/img/`. Run it after changing how the buttons or the popup look. To make only some of them, add languages or part of the names: `npm run screenshots -- ja uk 4-history promo`. The texts are in `store/locales/`. Set `CHROME_PATH` if the browser isn't found. To preview the pages, run `node store/serve.js`.

### Store descriptions
The detailed description for each language is in `store/descriptions/`; paste it into that language's listing in the Chrome Web Store dashboard. The title and the short summary come from `ext_name` (75 characters at most) and `ext_description` (132 at most) in `_locales/`, so they change when a new package is uploaded.

### Privacy policy page
`docs/privacy.html` is the hosted version of `PRIVACY.md`, published with GitHub Pages (Settings → Pages → Deploy from a branch → `main`, folder `/docs`) at https://jtikey.github.io/youtube-auto-liker/privacy.html. It is generated, so edit `PRIVACY.md` and then run:
```bash
npm run privacy
```
`npm test` fails if the page is out of date with `PRIVACY.md`.

### Running the Extension
1. Make changes to the code as needed.
2. Reload the extension in your browser to apply the changes.

## Contributing
1. Fork the repository.
2. Create a new branch (`git checkout -b feature-branch`).
3. Commit your changes (`git commit -am 'Add new feature'`).
4. Push to the branch (`git push origin feature-branch`).
5. Create a new Pull Request.

## Privacy Policy
The extension keeps your channel list and a history of the videos it liked in your browser, and never sends any of it to the developer. If you connect Google Drive, it also keeps a copy in your own Drive. For details, see the [Privacy Policy](PRIVACY.md).

## License
This project is licensed under the MIT License. See the `LICENSE` file for details.