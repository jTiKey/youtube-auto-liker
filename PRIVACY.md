# Privacy Policy

**Effective Date:** January 1, 2027

## Overview

This policy explains what information the YouTube Auto-Like extension ("the Extension") handles, where it is kept, and what it is used for.

In short: the Extension keeps a list of the channels you chose and a history of the videos it liked for you. That data stays in your browser, unless you choose to sync it through your own Google Drive. Nothing is ever sent to the developer.

## Information the Extension Handles

### Web history: videos the Extension liked
When the Extension likes a video for you, it saves:
- the video's ID and title
- the channel's address and name
- the time it liked the video, and why (for example, "channel is on" or "bell set to All")

This is the History you see in the Extension's popup. It is used to:
- color the like button gold on videos the Extension liked, including when you come back to them later
- avoid liking a video again after you unliked it yourself
- show you the list of videos the Extension liked

The history covers only videos the Extension liked. It does not record other videos you watch, pages you visit, or what you search for. It is kept in the browser's local extension storage on this device, and in your Google Drive if you connect it (see below). You can remove single entries or clear the whole history from the popup.

### Your auto-liked channels
For each channel you turn auto-like on for, the Extension saves the channel's address (for example `/@channelname`), name and permanent YouTube channel ID (so it still works when the channel changes its address), when you added it, and whether it was turned on by the notification-bell setting. For channels you turn off yourself, it saves the channel's address, ID and the time, so the bell setting doesn't turn them back on. This list uses Chrome sync storage. If Chrome sync is on, Google syncs the list between your signed-in browsers, the same way it syncs other extension settings. You can remove channels from the popup.

### Channel pictures
For channels that are on, the Extension keeps a small copy of the channel's public picture, so the popup can show it. It is copied from Google's image servers for YouTube (`yt3.ggpht.com` or `yt3.googleusercontent.com`) while you are on YouTube, when the channel is turned on, or when you visit it or open the Extension's checklist and there is no copy yet or the picture has changed. The copy is kept in the browser's local extension storage on this device only, is not part of backups, and is deleted after the channel is turned off. Opening the popup does not load anything from the internet.

### Settings, tutorial and install ID
The Extension also saves:
- its own settings
- whether you have seen the first-run tutorial
- a random install ID (a UUID) created the first time it is needed

The install ID is not linked to you, your Google account or your device. It is stored only in this browser. Its only use is to be written into backup files, so you can tell which browser a backup came from.

### Google Drive sync (optional, off by default)
If you connect Google Drive in the popup's Backup tab, the Extension keeps one file in your own Google Drive, so all your browsers have the same data. The file contains:
- your channel list, including channels you turned off yourself
- the history of videos the Extension liked
- the Extension's settings (not whether auto-like is paused)
- for entries you deleted, their address or video ID and when you deleted them, for about 180 days, so your other browsers delete them too

The file is in a hidden folder that Google Drive keeps for each app. The permission the Extension asks for (`drive.appdata`) gives access to that folder only, not to your other files. You sign in on Google's own page; the Extension never sees your password. It receives a temporary access token, which it keeps in the browser's memory only, and your email address, which it saves in this browser to show which account is connected and to renew the access. Data goes directly between your browser and Google, a minute after a change, every hour and when the browser starts.

**Disconnect** in the Backup tab stops the sync in that browser and removes the email address from it. You can choose to delete the file from Google Drive at the same time; other browsers that are still connected would create it again. You can also delete the file and remove the Extension's access in your Google account.

### What the Extension reads on YouTube pages
To work, the Extension reads parts of the YouTube video, Short or channel page you have open:
- the video ID, title, channel, length and whether it is live
- how much of the video has been played, if you chose to like videos only after watching some of them; this is counted while the page is open and is not saved
- whether the like button is already pressed
- the state of the channel's notification bell, when the bell setting is on (it is by default; you can turn it off in the popup's Settings tab)

If you open the Extension's checklist on YouTube's page of your subscriptions, it also reads the channels listed there (name, address, channel ID, bell state and the address of the picture) to show them. Only the channels you turn on or off are saved.

It uses this only to decide whether to like the video, and to show its buttons and that checklist. Nothing is kept except the history and channel list described above.

### What the Extension does not handle
- Your name, Google or YouTube account details, or passwords (and your email address only if you connect Google Drive, as described above)
- Your location or IP address
- Your keystrokes, mouse movements or scrolling
- Any website other than `https://www.youtube.com` (channel pictures come from Google's image servers for YouTube, as described above)

## How Information Is Used and Shared

- **Never sent to the developer.** The Extension has no server, and the developer never receives any of your data. Unless you connect Google Drive, the only network requests the Extension makes are to download channel pictures from Google's image servers, which YouTube's own pages use too. They are sent without cookies or your account, but like any download they show Google your IP address and which picture is requested.
- **Not sold or shared.** Your data is never sold or transferred to third parties.
- **Only for the Extension's purpose.** Data is used only to auto-like videos from the channels you chose and to show you what was liked. It is not used for advertising, analytics, profiling, or to determine creditworthiness or for lending purposes.
- **Google Drive:** only if you connect it, your data is saved in your own Google Drive, under Google's privacy policy.
- **Google:** Chrome sync storage is run by Google. If Chrome sync is on, Google syncs your channel list under its own privacy policy, like any other extension's synced settings.

The Extension's use of information complies with the [Chrome Web Store User Data Policy](https://developer.chrome.com/docs/webstore/user_data/), including the Limited Use requirements.

## Permissions Used

- **`storage`:** saves the channel list, the history, settings, the tutorial flag and the install ID, as described above.
- **`identity`:** opens Google's sign-in page when you connect Google Drive, and renews that access. Not used otherwise.
- **`alarms`:** runs the Google Drive sync a minute after a change and every hour, if you connected it.
- **Access to `https://www.youtube.com/*`** (content scripts): needed to show the auto-like buttons next to YouTube's like and Subscribe buttons, read the current video's channel, and click the like button for channels you chose. The Extension cannot access any other website.

## Backups (Export and Import)

When you choose **Export**, the Extension saves your channel list, history, settings and install ID to a file on your computer. When you choose **Import**, it reads a file you pick. Both happen only when you ask. The file never leaves your computer unless you move or share it yourself.

## Data Retention and Deletion

Data is kept until you delete it:
- Remove channels or history entries, or clear the whole history, from the popup.
- Uninstalling the Extension removes all of its stored data from your browser. A copy in your Google Drive stays until you delete it: when disconnecting in the Backup tab, or in Google Drive's settings under the connected apps.
- Backup files you exported stay on your computer until you delete them.

## Third-Party Services

The Extension works with YouTube through your browser, by clicking the like button on the page as you would. It does not use YouTube's APIs (Google Drive sync uses Google Drive's API) and does not change how YouTube handles your data. Your use of YouTube, including the likes the Extension makes for you, remains subject to [Google's Privacy Policy](https://policies.google.com/privacy).

## Data Security

Your data never leaves your browser, apart from Chrome's own sync of the channel list if you have it turned on, and Google Drive sync if you connect it. Data is sent to Google over an encrypted connection. It is protected by your browser's extension storage, and only the Extension can access it.

## Children's Privacy

The Extension is not directed at children and does not knowingly handle information from children under 13. The data it keeps is limited to the history and channel list described above.

## Your Choices and Rights

All the data the Extension keeps is on your own device, and in your own Google Drive if you connect it, under your control:
- **See it** in the popup's Channels and History tabs.
- **Export it** to a file from the Backup tab.
- **Correct or delete it** by removing channels or history entries, or clearing the history.
- **Remove all of it** by uninstalling the Extension, after deleting the copy in Google Drive if you connected it.

The developer holds no data about you, so there is nothing to request from the developer.

## Changes to This Privacy Policy

This policy may be updated from time to time. Changes will be reflected in the "Effective Date" at the top. If the Extension ever starts handling data in a new way, the policy will be updated before that change is released.

## Contact Information

If you have any questions about this Privacy Policy, please contact:

**Developer:** Viacheslav Khromiak  
**Repository:** [github.com/jTiKey/youtube-auto-liker](https://github.com/jTiKey/youtube-auto-liker)

---

This Privacy Policy applies only to the YouTube Auto-Like Extension and does not cover any other applications, websites, or services.
