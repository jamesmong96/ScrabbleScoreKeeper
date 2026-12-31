# Score Keeper for Scrabble players

A self-contained, no-build web app for keeping score in Scrabble games and checking words.
All data stays in your browser's `localStorage` — there is no server, proxy, or account.

## Features

- **Word check against 7 word lists**, compared side by side:
  | Source | Words | Notes |
  |---|---|---|
  | Collins Scrabble Words 2024 (CSW24) | 280,887 | International / UK tournament list |
  | NASPA Word List 2023 (NWL2023) | 196,601 | North American tournament list |
  | WGPO Official Words 2024 (WOW24) | 195,383 | Word Game Players Organization (North America) |
  | NASPA School Word List 2023 (NSWL2023) | 195,747 | School list |
  | Official Scrabble Players Dictionary 5 (OSPD5) | 109,928 | This copy stops at 12 letters; longer words show "n/a" |
  | ENABLE2K | 169,266 | Public-domain list |
  | Words With Friends | 168,826 | |
  <!-- WORDNIK (disabled until a valid API key is available):
  | [Wordnik](https://www.wordnik.com/) | — | online: `GET https://api.wordnik.com/v4/word.json/<word>/scrabbleScore`, needs a free key from [developer.wordnik.com](https://developer.wordnik.com/) |
  -->

  The lists come from [kamilmielnik/scrabble-dictionaries](https://github.com/kamilmielnik/scrabble-dictionaries/tree/f5390ebf98e407b5f0022c4058510e43bbb8f3b9/english),
  pinned to one commit and verified (see [Security](#security)). They are downloaded once (~13 MB) and stored together
  in localStorage, so checks work offline.

  Every result shows what **each** list said (✔ valid, ✖ not found, ⚠ error, — n/a). If the counted lists all agree,
  the word is **Valid** or **Invalid**; if they disagree it is flagged **Disputed** with links to official dictionaries,
  and you can add the word to **My Word List** (or mark it invalid). Your word list counts as valid in every game and
  can be managed in Settings. By default every list counts; in **Settings → Word sources** you can untick lists
  (e.g. count only CSW24 for international play, or only NWL2023 for North American play).
- **Score keeping** for 1–4 players, in one of three ways per turn:
  - **Type words**: tap letters to mark double/triple letter, double/triple word squares or blanks; the score is
    calculated automatically. Add several words per turn (main word plus cross-words) and tick the 50-point bingo.
    Every word is checked before the turn is submitted. If a word is invalid (or disputed and not in your word list),
    a dialog asks whether to **add it to your word list and submit**, **record the turn as 0 points** (the words are
    kept in the history, marked invalid), or cancel and edit the turn.
  - **Enter score** directly, optionally noting the words played (shown in uppercase with a grey **Manual** tag).
  - **Pass / exchange** (0 points).
- Undo the last turn, pause and resume games, and finish a game with end-of-game rack adjustments.
- The turn you're entering is saved as you type, so a refresh or closing the app doesn't lose it.
- **Reopen** a finished game from History if it was finished by mistake (its end-of-game adjustments are removed;
  enter them again when you finish).
- **History** of every game: date, duration, players, final scores, winner, every turn and word, each tagged
  **Valid**, **Invalid** or **My Word List**. Disputed words keep a **Disputed** tag next to the final decision.
  While a game is in progress you can still decide a disputed word from the turn table; marking it **Invalid**
  makes the whole play score 0 (official rule), adding it to your word list restores the score. Scores of every game
  in progress follow your decisions wherever you make them (turn table, Check word, Settings → My word list,
  clearing decisions, import, or changing which lists count). Single letters never count as words.
  When a game finishes, every word's tag is frozen with the game and can no longer be changed.
- Open in several tabs (or the installed app next to a browser tab): each window picks up changes made in the others
  instead of overwriting them.
  Statistics: wins, average and best scores per player, best word, best turn.
- **Export / import** games and your word list as JSON.
- **Light and dark themes**: quick toggle in the header, or **Settings → Appearance** (System / Light / Dark).
  System follows your device and switches live. All colours meet WCAG AA contrast (4.5:1) in both themes.

## Running it

The app must be served over `https://` or `http://localhost`: the browser's Web Crypto API, used to verify the
downloaded word lists, is not available on `file://` pages, and the app refuses unverified lists. Locally:

```bash
python3 -m http.server 8000 --bind 127.0.0.1
# then open http://127.0.0.1:8000
```

## Hosting on GitHub Pages

1. Push this folder to a GitHub repository.
2. **Settings → Pages → Deploy from a branch**, choose your branch and `/ (root)`.
3. The app is served at `https://<user>.github.io/<repo>/`.

When you publish a change, bump the `?v=` number on every link in `index.html` (e.g. `?v=0.6` → `?v=0.7`). That
number is also the app version shown in **Settings → About**.
Installed apps and returning visitors pick up the new version the next time they open the app online; without the
bump they could keep old styles or scripts.

## Installing as an app

The app is a Progressive Web App: it can be installed and then opens full screen and works offline.

- **Android (Chrome):** the install prompt, or **⋮ → Install app** (also **Settings → Install app** in the app).
- **iPhone / iPad (Safari):** **Share → Add to Home Screen**.
- **Desktop Chrome / Edge:** the install icon in the address bar, or **Settings → Install app**.

**iPhone/iPad:** the installed app has its own storage, separate from Safari. Use **History → Export** in Safari,
then **Import** in the installed app. Installed apps are also exempt from Safari deleting website data after 7 days
without a visit, so installing is the safest place to keep your history.

How it works: `manifest.webmanifest` (name, icons, colours) and `sw.js`, a service worker that saves the app's own
files. The page is fetched from the network first (3 s timeout, then the saved copy), scripts/styles/icons are
served from the saved copy by their `?v=` URL, and old versions are deleted. Word-list downloads are not touched;
they already live in localStorage. The app also asks the browser to keep its data (`navigator.storage.persist()`).
Icons are in `icons/`.

## Security

- **No third-party code.** All scripts are served from this repository; there are no CDNs or npm packages.
  A Content-Security-Policy only allows scripts and styles from the site itself and network requests to
  `raw.githubusercontent.com`.
- **Text is never parsed as HTML.** Everything is rendered with `textContent`; imported files are rebuilt field by field.
- **Pinned, verified word lists.** Lists are downloaded from one fixed upstream commit (not `master`), each file is
  capped at 5 MB while downloading, and its SHA-256 hash must match the value in `js/dictionary.js` before it is
  used. A changed, tampered or oversized file is rejected and shown as ⚠ for that list; the other lists keep working.
  Stored lists are capped at 1.5M characters so they can never crowd out your saved games.
- **No framing.** GitHub Pages can't send anti-framing headers, so `js/frame-guard.js` stops the app from running
  inside another site's frame (clickjacking): it tries to open the app as the top page, otherwise stays hidden.
- **Shared origin.** Every GitHub Pages project of the same user shares `https://<user>.github.io`, and therefore
  its localStorage. If you host other projects there, consider a custom domain for this app.

### Updating the word lists

1. Pick a new commit of [kamilmielnik/scrabble-dictionaries](https://github.com/kamilmielnik/scrabble-dictionaries/commits/master)
   and review the changes to the files in `english/`.
2. Compute the hashes at that commit:
   ```bash
   C=<commit sha>
   for f in csw24 nwl2023 wow24 nswl2023 ospd5 enable2k words-with-friends; do
     curl -s https://raw.githubusercontent.com/kamilmielnik/scrabble-dictionaries/$C/english/$f.txt | sha256sum | sed "s/-/$f.txt/"
   done
   ```
3. Update `COMMIT` and each `sha256` in `js/dictionary.js`. Browsers re-download the lists automatically because the
   stored lists are tied to the commit.

## Notes on the sources

- The lists are different dictionaries, so with every list counted many words are legitimately "Disputed"
  (CSW24 has ~88,000 words that NWL2023 doesn't). Untick lists in Settings to match the dictionary you play with.
- Not included: older editions (CSW07–22, NWL2018/2020, TWL06, OSPD4, …), OSWI (superseded by CSW) and general word
  lists (YAWL, Webster's Second, CD, popular). To add a list, append an entry (with its `sha256`) to `LISTS` in
  `js/dictionary.js` — append only, the order is part of the stored format.
<!-- WORDNIK (disabled until a valid API key is available):
- The Wordnik check uses its `scrabbleScore` endpoint: a score means "valid", "not found" (404) means "not valid".
  Use **Settings → Wordnik → Test** to confirm your key. The free tier is rate-limited.
-->

**Privacy:** words are checked locally against the stored lists; nothing you type is sent anywhere. The only network
requests are the one-time downloads of the word lists.
<!-- WORDNIK: with Wordnik enabled, checked words are also sent to api.wordnik.com along with your key, which is
stored only in your browser. -->

## Data storage

| Key | Contents |
|---|---|
| `sk.games.v1` | All games in a compact form: players, and per turn only the words and scores, e.g. `0QUIXOTIC26,QZXV32;1#30;0-` (~0.5K chars per game) |
| `sk.activeGame.v1` | ID of the game currently open |
| `sk.drafts.v1` | The turn being entered, per game in progress (cleared when the turn is submitted) |
| `sk.settings.v1` | Auto-check, which lists count, last player names |
| `sk.listWords.v1` | All 7 lists merged: 285,051 unique words, front-coded (~0.91M chars) |
| `sk.listMasks.v1` | One char per word: bitmask of which lists contain it (~0.29M chars) |
| `sk.listMeta.v1` | Pinned commit, per-list word counts, failed downloads, download date |
| `sk.recent.v1` | The last 30 words looked up on the Check word page (just the words) |
| `sk.rulings.v1` | My Word List (accepted words) and words you marked invalid |

Total for the word lists is ~1.2M characters, well within browser limits (storing the 7 lists separately would
need ~4.2M characters). Clearing your browser's site data deletes everything — use **History → Export** for backups.

## Development

Plain HTML/CSS/JavaScript, no dependencies or build step. (`package.json` only exists for the tests.)

- `manifest.webmanifest`, `sw.js`, `icons/` — installable app and offline support
- `js/frame-guard.js` — refuses to run inside a frame
- `js/theme.js` — applies the light/dark theme before the page is drawn
- `css/styles.css` — all colours are variables in section 1 (one set per theme)
- `js/scoring.js` — pure scoring logic (letter values, premiums, bingo, end-game adjustments)
- `js/wordlist.js` — merged, front-coded word-list storage with per-list bitmasks
- `js/gamecodec.js` — compact saved-game format
- `js/storage.js` — localStorage persistence
- `js/dictionary.js` — pinned, verified list downloads and the consensus logic
- `js/app.js` — UI

### Tests

```bash
npm install     # once: jsdom, used only by the end-to-end tests
npm test        # everything (~10 s); or: npm run test:unit / npm run test:e2e
```

- `tests/*.test.js` — unit tests: scoring, the saved-game format, word-list storage, the worked examples from the
  official rules (`official-rules.test.js`), and release checks (`release.test.js`: every link in `index.html` has
  the same `?v=`, linked files and manifest icons exist, the security policy is intact).
- `tests/e2e/*.test.js` — the whole app driven in jsdom: games, word checks and disputed words, rescoring, frozen
  finished games, themes, the Rules tab, failed/tampered/oversized list downloads, the frame guard, export/import
  (including hostile files), the saved turn in progress and reopening finished games.
- The word lists are not in the repo: the tests download them once from the pinned commit, verify them against the
  hashes in `js/dictionary.js`, and keep them in `tests/.cache/` (git-ignored). Tests that are not about downloading
  start from lists already built once by the app (`bootWithLists()` in `tests/e2e/helpers.js`), which keeps the suite fast.

GitHub Actions (`.github/workflows/test.yml`) runs `npm test` on every push to `main` and on pull requests.

## Scoring rules

The scoring follows the official rules (also shown in the app's **Rules** tab):

- **Letter values:** A E I O U L N S T R = 1 · D G = 2 · B C M P = 3 · F H V W Y = 4 · K = 5 · J X = 8 · Q Z = 10 · blank = 0.
- **Premium letter squares** (double / triple letter) multiply that tile and are counted *before* word premiums.
- **Premium word squares** (double / triple word) multiply the whole word; two in one word multiply (4× or 9×).
- Premiums count **only on the turn** a tile is placed on them.
- **Blanks** score 0, even on a letter premium, but still double or triple a word.
- Every word formed in a turn is scored; a shared tile counts, with its premium, in each word.
- **Bingo:** playing all 7 tiles adds 50 points, after doubling or tripling.
- **Invalid word** after a challenge: tiles are taken back and the turn is lost (a 0-point turn).
- **End of game:** each player's score is reduced by their unplayed tiles; a player who used all their tiles adds the
  total of everyone else's unplayed tiles.
- **Ties:** the higher score *before* the unplayed-tile adjustments wins.

References (checked December 2026):

- Hasbro, *SCRABBLE® Crossword Game — Game Rules* (2003), US & Canada: <https://www.hasbro.com/common/instruct/Scrabble_(2003).pdf>
- Mattel, *SCRABBLE® How to Play*, instruction sheet 53639 (other countries): <https://service.mattel.com/instruction_sheets/53639-ENG.pdf>
- Hasbro Consumer Care, letter values and tile distribution (total face value 187): <https://hasbro-new.custhelp.com/app/answers/detail/a_id/55/>

Clubs and tournaments may use their own rules for details such as the end of the game.

## Disclaimer

Unofficial fan tool. SCRABBLE® is a trademark of Hasbro, Inc. in the USA and Canada and of Mattel, Inc.
elsewhere. This project is not affiliated with them or with any of the word sources.
