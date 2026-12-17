# OpenReview Chess

Free, unlimited chess game reviews in the style of chess.com's Game Review:
accuracy, move labels (Brilliant → Blunder), best moves, eval bar, evaluation graph,
Game Rating, Advanced Stats, a free analysis board and more.

Stockfish 18 Lite runs **on your own computer**. Nothing is sent anywhere, and your
chess.com free daily review is not touched.

---

## Install (Windows and Mac, same steps)

1. Download the latest `OpenReview-Chess.zip` from the **Releases** page (or click
   *Code → Download ZIP* on this page) and unzip it.
   Keep it somewhere permanent (e.g. Documents). Chrome loads it from there.
2. Open Chrome and go to `chrome://extensions`
3. Turn on **Developer mode** (switch in the top-right corner).
4. Click **Load unpacked** and choose the unzipped folder (the one that contains `manifest.json`).
5. Click the puzzle-piece icon in Chrome's toolbar and **pin** OpenReview Chess.

Works in Chrome, Edge, Brave and other Chromium browsers.

To update later: replace the folder's files, then click the ↻ (reload) button on
the extension's card in `chrome://extensions`.

## How to use

- **On chess.com:** open any finished game (or finish one). A teal **★ Free Review**
  button appears under chess.com's "Game Review" button (or in the bottom-right corner).
  Click it — the review opens in a new tab and starts automatically.
- **Toolbar button:** enter your chess.com username once, then
  - **Review this game** (when you're on a game page)
  - **Review my last game**
  - click any game in **Recent games**
  - or paste a PGN (backup option)
- **Keyboard:** ← → move through the game, ↑ / ↓ start / end, Space autoplay,
  F flip board, Esc leave an analysis line.
- **Analysis board:** move any piece on the board to try your own ideas. The engine
  shows the top 3 lines live. Click **Resume** to go back to the game.
- **Settings (⚙):** board colours, piece style (29 sets, with previews), sounds (recorded wood, soft wood,
  or your own files), coordinates, arrows, Quick/Deep default, username.
- **Sounds:** a free sound set picked to match chess.com-style sounds as closely as possible (see
  `sounds/free/CREDITS.txt`). Other free sets are in Settings. To use your own clips, put
  `clip01.wav` … `clip13.wav` in `sounds/mine/` and pick "My sound file".
- **Your own sounds (folder):** put `move.mp3`, `capture.mp3`, `castle.mp3`, `check.mp3`, `promote.mp3`,
  `end.mp3` (or .wav) in `sounds/custom/`, reload the extension, and pick "My own sounds".

Quick analysis = depth 16 (tuned to match chess.com's numbers). Deep = depth 18.
After the review opens, the key moves (mistakes, blunders, misses, great/brilliant candidates) are
double-checked at depth 24 in the background, and the labels update when that finishes.
The analysis board keeps thinking (up to depth 40) while you stay on a position.

**Speed and CPU:** the engine runs on several CPU cores at once. Settings → CPU usage:
Light (2 cores), Balanced (half your cores, default) or Max (fastest).

**Auto-analysis:** when a chess.com game ends (chess.com's "Game Review" button appears), the
extension starts analysing in the background, so the review is ready or nearly ready when you
click Free Review. Nothing runs while a game is still being played, and games that are still in
progress are refused. Turn it off in Settings if you prefer. (Chrome/Edge only.)
Finished reviews are saved, so reopening a game is instant.
If someone already reviewed a game on chess.com, its public accuracy numbers are shown instead
(marked "from chess.com").

## How close is it to chess.com?

Tuned against 6 real games (12 player reviews):
- Accuracy: within about 1.5 points on average (worst case about 7)
- Individual move labels: about 7 out of 10 match exactly; the rest are usually one step off
  (e.g. Mistake vs Blunder)
- Game Rating, two styles (Settings → Game Rating style):
  - Realistic (default): compares your accuracy with what is normal at your rating. An average game
    gives about your rating; a perfect game lifts you ~700-800 points at most.
  - Like chess.com: chess.com's more generous scoring, within about ±125 of chess.com on average.
- Eval bar: same straight-line scale as chess.com (±4 pawns fills the bar), numbers cut to one decimal.

chess.com's exact formulas are secret, so small differences are normal.

## Files

| Folder | What it does |
|---|---|
| `manifest.json` | Tells Chrome what the extension is and what it may access |
| `content/` | Adds the "Free Review" button on chess.com |
| `background.js` | Opens the review tab when you click the button |
| `popup/` | The menu from the toolbar icon (recent games, paste PGN) |
| `review/review.js` | The review page: loads the game, runs the engine, draws everything |
| `review/analysis.js` | **The brain:** move labels, accuracy, Game Rating, Explain text, coach line. All tuned numbers are at the top in `P` |
| `review/board.js` | The chessboard, arrows and label badges |
| `review/engine.js` | Talks to Stockfish |
| `review/game.js` | Gets games from chess.com's public API and reads PGNs |
| `engine/` | Stockfish 18 Lite (WebAssembly) |
| `data/openings.json` | Opening names and book moves |

## Licences

- Stockfish — GPLv3 (https://stockfishchess.org)
- Piece sets — see `pieces/LICENSES.txt` (maestro/fresca/cardinal/tatiana/staunty: CC BY-NC-SA 4.0
  by sadsnake1; merida, cburnett: GPLv2+)
- Sounds — recorded clicks from PyChess (GPLv3); the rest made for this project
- chess.js — BSD-2-Clause
- Opening names — Lichess chess-openings, CC0

Because Stockfish is GPLv3, if you publish this extension the whole extension must be
shared under GPLv3 too — see `LICENSE`. Not affiliated with chess.com.
