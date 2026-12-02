# Chess Zen (web)

A calm, fully client-side Chess.com game reviewer. Stockfish runs in your browser (WebAssembly in a Web Worker), games and puzzles live in IndexedDB, and there is no server. It deploys as a static site on GitHub Pages.

## Deploy to GitHub Pages

1. Push this folder to a GitHub repo on the `main` branch.
2. In the repo, go to **Settings → Pages → Build and deployment → Source** and choose **GitHub Actions**.
3. Push again (or run the workflow from the **Actions** tab). The workflow downloads Stockfish from npm, adds it to the site, and publishes it.

Your site appears at `https://<you>.github.io/<repo>/`. The first visit downloads the engine once; a service worker caches it afterwards.

## Run locally

```bash
node scripts/fetch-engine.mjs      # one-time: downloads Stockfish into ./engine
python3 -m http.server 8000        # or: npx serve
```

Open http://localhost:8000. (ES modules and Web Workers need http, not `file://`.)

## Using it

1. Type your Chess.com username, press **Sync games**, pick last N games or a date range.
2. **Game Review**: choose a game, **Review game** (or **Review all**). `←` `→` step through moves, `f` flips the board.
3. **Puzzles**: your mistakes as interactive positions. Drag or click-click a move.

## Background Puzzle Miner

As soon as a username is set, a quiet indicator in the bottom-left corner shows `Indexed 42 / 310 games` with a **Pause / Resume** toggle.

- Fetches your archive list and stores the newest 12 months of games (`MONTHS` in `js/miner.js`; raise it for your full history).
- Scans one unscanned game at a time at depth 12, newest first, in a Web Worker, while the tab is open.
- Checks only your moves, and skips the second search whenever you played the engine's first or second choice.
- Saves **blunders** and **missed wins** (you were +3 or better and let it slip) straight into the puzzle pool.
- Skips any game already scanned or fully reviewed. Progress persists across reloads. A manual review always jumps ahead of the miner.

## Notes

- Browsers can't set a custom `User-Agent`, so the Chess.com request is sent without one. The public API allows cross-origin requests.
- Data is stored per browser (IndexedDB). Clearing site data resets it.
- Uses single-threaded Stockfish WASM so it works on plain GitHub Pages (no special headers). Expect it to be slower than a native binary.
- Piece images load from chessboardjs.com and libraries from cdnjs/unpkg; the service worker caches them.
- Needs a browser with nested Web Workers (Chrome, Edge, Firefox, Safari 15.5+).
