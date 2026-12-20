# YouTube Auto-Like Extension

## Overview
This extension automatically likes while watching YouTube videos if subscribed with the notification bell on. It interacts with the YouTube page to detect the like button and performs the like action on behalf of the user.

## Features
- Automatically likes YouTube videos if the user is subscribed and has notifications on.
- Changes the color of the like button to gold after liking the video, or to light blue if the video was already liked.
- Works when moving between videos inside YouTube, without a page reload.
- Likes the current video as soon as you switch its channel's bell to "All".
- Shows a short tutorial on the first video you open after installing.

## Permissions
- **`storage`**: Remembers that you've seen the first-run tutorial.

The content scripts run only on `https://www.youtube.com/*` pages.

## Limitations
- Notification-bell detection reads the bell button's accessibility label, so it currently works only with YouTube set to English.
- YouTube changes its markup from time to time; if auto-liking stops working, the selectors in `content.js` may need updating.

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
1. Open YouTube and navigate to a video.
2. If you are subscribed to the channel and have the notification bell turned on, the extension will automatically like the video and change the like button color to gold.

## Development
### File Structure
- `manifest.json`: Extension manifest (Manifest V3).
- `content.js`: Content script. Listens for YouTube's `yt-navigate-finish` event, waits for the like and notification-bell buttons of the current video, likes the video if the bell is set to "All" (or is switched to "All" while you watch), and colors the like button.
- `tutorial.js`: The first-run tutorial overlay.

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