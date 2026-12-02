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
| Stopped: **drag ◀ ▶** (One word) | Step back / ahead word by word (soft tick + vibration) |
| Flick **down** (One word) | Dictionary for the current word |
| Flow: drag · tap · double-tap a word | Look around · jump there · dictionary |
| Pages: tap · long-press a word | Start reading there · dictionary |
| Keyboard | Space play · ← → word · J K sentence · D dictionary · M menu |

Views: **One word** (optionally the previous and next word, with adjustable visibility under Read → *Words before & after*; very long words shrink to fit, the red letter stays centred),
**Flow** (the paragraph moves so the red letter never moves), **Pages** (one chapter, tap a word to start there).
Menu tabs: Read · Book (stats, contents, words you looked up) · Library · Sync.

**Read settings:** focus letter (*middle* — default, *balanced* ≈35% in, *early* = Spritz rule) · speed · pause strength (punctuation, paragraphs) · word position (*red letter at the centre* — default — or *whole word centred*) · paragraph shown faintly while paused ·
words before & after · sounds & vibration (stepping, each speed step, halfway-to-lock nudge, a mechanical lock "ka-chunk") · Flow style (*fixed focus* or calmer *line by line*) · glide ·
reading font (Zen Kaku, OpenDyslexic, Atkinson Hyperlegible, Lexend, Literata) · text size (70–200%) · letter spacing.

**Word splitting:** punctuation on its own (". . .", a lone dash) joins the word before it, ". . ." becomes "…";
long hyphen chains ("The-Nile-is-the-longest-river…") are split into chunks of about 12 letters, while ordinary
compounds (well-known, mother-in-law) stay whole; "said—and" splits after the dash. Books imported with older rules
are converted automatically when the app opens, keeping paragraphs, chapters and your place (synced positions too).

**Timing:** long words stay longer (+9% per letter past 6, up to 2.2×); clear pauses at commas, colons and
sentence ends, longer at paragraph ends and headings. Reading eases in: after a long break or when you open the
app it starts at about 55% of your speed and smoothly reaches full speed over ~30 words (shorter ramp after short pauses).

**Progress bar:** chapter marks on the line, the current chapter as a darker band; below it, time left in this
chapter and in the book, computed from the real timing (word lengths + pauses) at your speed.

**Updates:** when a new version has downloaded, Stillword asks *Update now?* — no need to close anything.

**Dictionary** — Wiktionary (English, Spanish and more, free). Every word you look up is saved per book;
looked-up meanings are kept on the device, and words looked up offline get their meaning next time you're online.

**Stats** (Book tab, and a summary card when you finish): start date, time spent reading, sessions and days,
real reading speed (words ÷ time on screen) and whether you're getting faster than your first sessions,
best day, biggest and longest session, words looked up, and time left at your own pace.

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
src/sync/                   Google Drive app folder: merge rules, sync pass, sign-in, journals (stats + words)
src/dictionary.js           Wiktionary look-ups, offline cache, your word list
src/stats.js                reading sessions → stats
src/ui/gestures.js          touch controls as a small state machine
src/ui/views.js             One word / Flow / Pages drawing
sw.js, manifest.webmanifest offline install
```

```
npm install     # test tools only
npm test        # 36 tests: text, PDF clean-up, EPUB, sync, gestures, dictionary, stats, offline list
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
Stats and looked-up words sync too: each device writes only its own `journal-<device>.json`
(its reading sessions, the word list and removals) and reads the others', so nothing ever clashes.
A word removed on one device disappears on the other, unless you look it up again later.

Google Cloud project `stillword-86d06`, public Web client ID in `src/sync/auth.js`.
Authorized JavaScript origins (set 2 Dec 2026): `https://stupidgiant.github.io` and `http://localhost:4173`.
Any new address the app is opened from must be added there, or sign-in fails.

Published at **https://stupidgiant.github.io/fast-reader-2000/** (GitHub Pages, branch `main`, root).

Third-party code: PDF.js (Apache-2.0), fflate (MIT), fonts Zen Kaku Gothic New, OpenDyslexic, Atkinson Hyperlegible, Lexend, Literata (all SIL OFL) — licences in `vendor/` (PDF.js keeps its licence in the file header).
