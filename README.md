# YouTube Auto-Like Extension

## Overview
This extension automatically likes YouTube videos from the channels you choose. Turn it on for a channel with the auto-like button next to the like button, and every video you open from that channel is liked for you.

## Features
- An auto-like button next to the like/dislike buttons on every video. It turns gold when auto-like is on for that channel.
- Turning it on also likes the video you're watching.
- The like button turns gold when the extension liked the video, or light blue if you had already liked it.
- The toolbar popup lists your auto-liked channels and lets you remove them.
- Your channel list is saved with `chrome.storage.sync`, so it follows your Chrome profile.
- Works when moving between videos inside YouTube, without a page reload.
- Shows a short tutorial on the first video you open after installing.
- Optional, currently without a UI: also auto-like when a channel's notification bell is set to "All" (the `bellAutoLike` setting in `storage.js`, off by default).

## Permissions
- **`storage`**: Saves your list of auto-liked channels and remembers that you've seen the tutorial.

The content scripts run only on `https://www.youtube.com/*` pages.

## Limitations
- Channels are identified by their URL (usually the `@handle`). If a channel changes its handle, turn auto-like on again.
- The optional bell trigger reads the bell button's accessibility label, so it only works with YouTube set to English.
- YouTube changes its markup from time to time; if auto-liking stops working, the selectors in `content.js` and `toggle.js` may need updating.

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

## Usage
1. Open a YouTube video.
2. Click the auto-like button (thumbs-up with a lightning bolt) next to the like button. It turns gold, and the video is liked.
3. From now on, every video from that channel is liked when you open it.
4. Click the extension's toolbar icon to see or remove your channels.

## Development
### File Structure
- `manifest.json`: Extension manifest (Manifest V3).
- `storage.js`: Saved channels and settings (`chrome.storage.sync`), shared by the content scripts and the popup.
- `toggle.js`: The auto-like button shown next to the like button.
- `tutorial.js`: The first-run tutorial overlay.
- `content.js`: Main content script. Listens for YouTube's `yt-navigate-finish` event, identifies the current video's channel, adds the toggle, likes the video if the channel is on (or, with `bellAutoLike`, if the bell is set to "All"), and colors the like button.
- `popup.html` / `popup.js`: Toolbar popup listing the auto-liked channels.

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
This extension respects your privacy and does not collect any personal data. For detailed information about data handling and permissions, please see our [Privacy Policy](PRIVACY.md).

## License
This project is licensed under the MIT License. See the `LICENSE` file for details.