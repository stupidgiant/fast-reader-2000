# Stillword (fast-reader-2000)

A personal one-word-at-a-time (RSVP) reader for your own PDFs and EPUBs.
Paper-white screen, one word in the middle with a red focus letter, NieR-style menus.
Installable on the computer (Vivaldi/Chrome) and the Android tablet, fully usable offline,
with optional Google Drive sync between devices.

## Reading

| Do this | What happens |
|---|---|
| **Hold** the screen | Reads; let go to pause |
| While holding, slide **right / left** | Faster / slower (25 wpm steps) |
| While holding, swipe **up** | **Locks** — keeps reading after you let go |
| **Tap** | Stops |
| Quick flick ◀ ▶ (One word) | Next / previous sentence |
| Flow: drag, tap a word | Look around / jump to that word |
| Keyboard | Space play · ← → word · J K sentence · M menu |

Views: **One word**, **Flow** (the paragraph moves so the red letter never moves), **Pages** (one chapter, tap a word to start there).
Menu tabs: Read · Contents (chapters) · Library · Sync.

## How it's built

No build step — plain HTML/CSS and JavaScript modules.

```
index.html, styles.css      screen and look
src/main.js                 wiring: playback, gestures, menu, library, sync
src/book.js, text.js        book model (chapters → paragraphs → words), cleanup, red-letter position
src/timing.js               how long each word stays on screen
src/import/pdf-clean.js     PDF clean-up: lines, headers/footers/page numbers, broken words, paragraphs, headings
src/import/pdf.js, epub.js  PDF (PDF.js + its table of contents) and EPUB (spine, nav/NCX titles) import
src/store.js                everything saved on the device (IndexedDB)
src/sync/                   Google Drive app folder: merge rules, sync pass, sign-in
src/ui/gestures.js          touch controls as a small state machine
src/ui/views.js             One word / Flow / Pages drawing
sw.js, manifest.webmanifest offline install
```

```
npm install     # test tools only
npm test        # 19 tests: text, PDF clean-up, EPUB, sync, gestures, offline list
npm start       # http://localhost:4173
```

When you change any file, bump `VERSION` in both `src/main.js` and `sw.js` (a test checks they match),
otherwise installed copies keep the old version.

## Sync

Books (original files) and one small position file per book live in Drive's hidden **app data** folder,
using the `drive.appdata` permission: Stillword can't see anything else in your Drive, and it uses your
normal Google storage. The newest position wins; if both devices read since the last sync at clearly
different places, Stillword asks which to keep. Nothing is ever deleted from Drive automatically.
The Google sign-in lasts about an hour; tap **Sync now** again after that.

Google Cloud project `stillword-86d06`, public Web client ID in `src/sync/auth.js`.
Authorized JavaScript origins (set 2 Dec 2026): `https://stupidgiant.github.io` and `http://localhost:4173`.
Any new address the app is opened from must be added there, or sign-in fails.

Published at **https://stupidgiant.github.io/fast-reader-2000/** (GitHub Pages, branch `main`, root).

Third-party code: PDF.js (Apache-2.0), fflate (MIT), Zen Kaku Gothic New font (SIL OFL) — licences in `vendor/` (PDF.js keeps its licence in the file header).
