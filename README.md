# CCG Suite

A browser-based toolkit for making a collectible card game. It is a static site: no build step, no server.

| Program | What it does |
|---|---|
| **Card Designer** | Lay out card templates with shapes, text and imported graphics, bind them to spreadsheet columns, export print-ready PNG/PDF. |
| **Deck Builder** | Browse, search, filter and sort every card. Create, name, duplicate and delete decks. |
| **Play vs Bot** | The Four Corners rules enforced on a flat board, against a simple computer opponent. |
| **Match Player** | A 3D table with no rules enforced, for 2–4 players plus spectators, played in real time over a shared link. |
| **Game data** | Where the card spreadsheet comes from, lookup tables, deck rules, and the project file. |

Card data lives in your spreadsheet. Everything else (templates, icons, lookup tables, settings) lives in one **project file**.

## Put it on GitHub Pages

1. Create a repository and upload the contents of this folder to its root (`index.html` must be at the top level).
2. In the repository: **Settings → Pages → Build and deployment → Deploy from a branch**, pick `main` and `/ (root)`, save.
3. After a minute the site is at `https://<your-user>.github.io/<repository>/`.

To try it on your own computer first, run a local web server in this folder (opening `index.html` directly from disk will not work, because browsers block module scripts on `file://`):

```
python -m http.server 8000
```

then open `http://localhost:8000`.

## Card data

Open **Game data** and paste either:

- a **Google Sheet link** shared as *Anyone with the link → Viewer* (or a *File → Share → Publish to web* link), or
- the path of a spreadsheet in the repository, such as `data/FourCorners.xlsx`.

The sheet is pulled fresh every time the app opens, and on demand with the ⟳ button. If the source cannot be reached, the last successful pull is used and a warning is shown. You can also upload an `.xlsx`, `.xls` or `.csv` by hand; that only affects your own browser.

- The first row is the header row. Every column is available in templates as `{column name}`.
- Give every card a unique `id` that never changes. Decks and matches refer to cards by ID.
- The app looks for columns named id, name, cost, type, faction/color and rarity. If yours are named differently, map them under **Game data → Columns**.
- In any text cell: `**bold**`, `*italic*`, a line break for a new line, and `:icon:` for an inline icon. The sheet's own tags work too: `<bold>`, `<italic>`, and `<TB/>`, `<WB/>`, `<BS/>`, `<SM/>` are drawn as the icons named TB, WB, BS and SM.

`data/FourCorners.xlsx` is the Four Corners playtest sheet. Cards are read from its first tab; the deck-list tabs are ignored unless you select them under **Game data → Card data**.

## Templates and publishing

Edits you make in the Card Designer and on the Game data page are saved **in your browser** as you work, and the top bar shows "Unpublished changes". To publish them for everyone:

1. **Game data → Project file → Download project.json**
2. Commit `project.json` to the root of the repository.

Until a `project.json` exists, the site uses the built-in Four Corners project.

How templates pick cards: each front template has a rule such as `{type} == "Unit"`. A card uses the first template in the list whose rule matches; a template with an empty rule takes everything left over. Layers can have their own "show only when" rule, for example `{rarity} == "Legendary"`.

**Lookup tables** (Game data) turn a column value into something a template can use. The starter project maps `Faction` to `{factionColor}` and `{factionDark}`.

## Art

Image layers load from a path such as `art/{art}`, where `art` is a column holding a file name. Put the files in the `art/` folder of the repository. Until a file exists, a generated placeholder is drawn. To preview art before uploading it, use **Game data → Preview an art folder from this computer**.

## Print export

Card Designer → **Export for print**:

- **PNG per card, zipped**: 825 × 1125 px at 300 DPI for poker cards (2.5 × 3.5 in plus 1/8 in bleed).
- **PDF, one card per page**: page size is the card plus bleed.
- **PDF cut sheets**: Letter, A4, A3 or Tabloid with crop marks, optional pages of backs for double-sided printing.

Output is RGB. Browsers cannot produce CMYK files; print services that need CMYK convert on their side.

## Password protection

GitHub Pages cannot put a login in front of a site. What this app can do instead:

1. **Game data → Project file → Download a password-protected copy…**
2. Commit `project.enc.json` to the repository root and delete `project.json` if there is one.

Visitors then get a password prompt, and the project (templates, lookup tables, and the link to your Google Sheet) is encrypted with that password (AES-256-GCM, key derived with PBKDF2). Without the password the app has nothing to show.

Limits you should know about:

- Files stored in the repository are not encrypted: anything in `art/` or `data/` can be fetched by someone who knows or guesses its address. Keep card data in the Google Sheet (its link is inside the encrypted project) and remove `data/FourCorners.xlsx` from the repository once the sheet link is in place.
- If the repository itself is public, everything in it is public. Publishing a Pages site from a private repository needs a paid GitHub plan.
- For a real login in front of every file, host the same folder on a service that offers access control (for example Cloudflare Pages with Cloudflare Access).

## Play vs Bot

The rules-enforced game for two players: you against a simple bot. Pick a deck for each side and play; **Rules in this mode** on the setup screen lists the rules exactly as the program applies them, including the assumptions that still need confirming.

Only cards whose rules text has been programmed can be used. Right now that is every card in the two starter decks (Black-Green Spiders and Mono-Green Duelists) plus characters with no text beyond Non-Wizard, Infamous, Wild Animal, Construct or Unique. The Deck Builder has a **Vs Bot** filter that shows which cards qualify, and decks containing other cards are greyed out on the setup screen.

To make another card playable, add an entry to `SCRIPTS` in `js/game/cards.js`, keyed by the card's name in lower case. The entries already there show the hooks: `onPlay`, `startOfTurn`, `onEnemyEnter`, `afterWin`, `duelBonus`, `canEnter`, `costFor`, `extraQuests` for characters; `canPlay` / `play` / `ai` for actions; `wb` for spells. Rule constants (fame to win, hand size, player character power) are at the top of `js/game/engine.js`, and the four locations are just below them.

## Online play

- **Create a match**, then **Copy invitation link** and send it. The link opens the Match Player with the code filled in.
- The match runs in the host's browser tab. If the host reloads, the lobby offers **Resume match**; players reconnect on their own. If the host closes the tab for good, the match is over.
- Players connect directly to the host (WebRTC). Finding each other uses the free public PeerJS server by default. If someone on a strict network cannot connect, add a TURN relay under **Game data → Online play connection**, or point the app at your own PeerJS server there.
- Hands, face-down cards and deck order are never sent to the other players. Anything done to hidden cards (peeking, searching a deck) is written to the table log.
- "Connect between tabs of this browser only" on the lobby links tabs without the internet, which is useful for trying things out alone.

Controls are listed under **Controls** on the table. The short version: drag to move, drag from a pile to lift its top card, Shift-drag to move a whole pile, double-click a deck to draw, right-click for a menu, `F` flip, `Q`/`E` turn, `R` shuffle or roll.

## Windows desktop app

`desktop/` holds a small launcher that carries the whole site inside one `CCGSuite.exe`. Running it serves the site from your own computer at `http://127.0.0.1:47615/` and opens it in a window (Microsoft Edge in app mode, or your default browser). Close the console window to quit.

- Build it with `sh desktop/build.sh` (needs Go; works from Windows, macOS or Linux). It packs whatever is in the repository at that moment, including `project.json` and `art/`.
- If the `.exe` sits in a folder that has an `index.html` next to it, it serves that folder instead of its built-in copy.
- Decks and unpublished edits are saved per address, so the desktop app and the website each keep their own.
- Invitation links made in the desktop app point at the address under **Game data → Online play connection → Public site address**, because other players cannot open an address on your computer.

## What is stored where

| Thing | Where |
|---|---|
| Card data | Your spreadsheet |
| Templates, icons, lookup tables, settings | `project.json` in the repository (working copy in the browser until published) |
| Decks | The browser they were built in; move them with deck codes |
| A hosted match | The host's browser tab |

## Folder map

```
index.html          the app
css/                styles and font declarations
js/core/            data import, project file, card renderer, decks
js/apps/            the programs: designer, export, decks, arena (Play vs Bot), play, game data
js/game/            rules engine, card scripts and the bot for Play vs Bot
vendor/             three.js, PeerJS, SheetJS, jsPDF, JSZip (all loaded locally, no CDN)
fonts/              Cinzel, Crimson Pro, Barlow Condensed, Inter (open licenses)
data/               FourCorners.xlsx
art/                card art goes here
```

Spreadsheet parsing uses SheetJS 0.18.5, the last version published to npm. It is fine for your own sheets; do not use it to open spreadsheets from people you do not trust.
