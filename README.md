# SuperCorks Bookmark Sidebar

A Chrome extension that opens a persistent side panel for managing your bookmarks without leaving the current tab.

## Features

- Browse the full bookmark tree in Chrome's side panel
- Search bookmarks and folders instantly
- Create new bookmarks and folders
- Rename existing bookmarks and folders
- Move bookmarks and folders to a different parent folder
- Delete bookmarks or whole folder trees
- Reveal search results inside the live bookmark tree

## Load the extension in Chrome

1. Open `chrome://extensions`
2. Turn on **Developer mode**
3. Click **Load unpacked**
4. Select this folder:

   `/Users/simon/supercorks/bookmarks-chrome-extension`

5. Click the extension's toolbar icon to open the side panel

## Notes

- The extension uses Manifest V3 with the `bookmarks`, `sidePanel`, and `storage` permissions.
- It targets Chrome 114 or newer because the side panel API requires Chrome 114+.
