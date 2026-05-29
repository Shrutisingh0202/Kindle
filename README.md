# MyLibrary — Personal Kindle-Style Reader

A full-featured offline PDF reader that works as an installable app on your phone and laptop.

## Features

- 📚 Upload & read PDFs locally (stored on your device)
- 🖊️ Highlight in yellow, green, blue, pink
- ✏️ Underline text
- 💬 Add notes to selections
- 🔖 Bookmarks with custom images
- 🌙 4 reading themes (cream, dark, white, night mode)
- 🔍 Search within books
- 📑 Table of contents navigation
- 🔄 **Cross-device sync** via GitHub Gist (annotations & progress, not PDF files)
- 📱 **Installable PWA** — works offline on phone & laptop
- 🎨 Custom app icon (upload from the app itself)
- 👆 Swipe to turn pages on mobile
- 🤏 Pinch to zoom

---

## Deploy to GitHub Pages

1. Fork or upload this folder to a **new GitHub repository**
2. Go to **Settings → Pages**
3. Set source to **main branch / root folder**
4. Your app will be live at `https://YOUR-USERNAME.github.io/REPO-NAME/`

---

## Cross-Device Sync Setup

Your **PDF files stay local** (they're too large to sync). Your **highlights, notes, bookmarks, and reading progress** sync via a private GitHub Gist.

### Steps:
1. Go to [github.com/settings/tokens](https://github.com/settings/tokens)
2. Click **Generate new token (classic)**
3. Give it a name like "MyLibrary Sync"
4. Check the **`gist`** scope only
5. Copy the token (starts with `ghp_`)
6. In MyLibrary, tap ⚙️ Settings → paste your token → **Save & Test**
7. Tap the sync icon (🔄) in the library to push your data

### On a new device:
1. Open the app → Settings → paste your token + your Gist ID
2. Tap the sync icon → your annotations and progress will load
3. Re-upload your PDFs (they're stored locally per device)

---

## Install on Phone

**Android (Chrome):**
- Open the site in Chrome
- Tap the three-dot menu → "Add to Home Screen" or "Install App"

**iPhone (Safari):**
- Open the site in Safari
- Tap the Share button → "Add to Home Screen"

---

## File Structure

```
index.html       — main app
css/style.css    — all styles
js/db.js         — IndexedDB storage
js/sync.js       — GitHub Gist sync
js/reader.js     — PDF rendering & annotations
js/app.js        — app controller
sw.js            — service worker (offline)
manifest.json    — PWA manifest
icons/           — app icons
```
