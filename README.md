# chess but better

Browser port of the love2d "chess but better": normal chess with a few disagreements
on captures. If a capture happens, chaos applies — mutiny, detonation, clone, revenant,
warp, morph, defect, bond — plus a 2% coronation that hands the capturer's side a free
queen. Pawn promotion is a weighted wheel (Knight 41%, Bishop 29%, Rook 24%, Queen 6%).
Cash out turns a selected piece into pawns: Queen 9, Rook 5, Bishop 3, Knight 3.

## Run

ES modules, so serve the folder — no build step.

```
node serve.js
```

Open http://localhost:8123 — `index.html` is the landing page; the other pages are
`online.html` (create / join), `rules.html` (rules and controls), `testing.html` (the testing
board) and `game.html` (the board itself). Online play works through the same `POST /api/room` endpoint
on this server (its rooms live in memory, and it prints your LAN address so a friend on the same
network can open it too). It has no dependencies; on Vercel the same endpoint runs as the function
`api/room.js` with rooms stored in Upstash Redis. Any static server can still serve the offline
game (`python -m http.server`), just not online play.

## Online

- Landing page → **Play with a friend** (or the **Play online** tab) → **Create a game**. You get a
  four-letter code (no I or O) and play White. Nothing happens on the board until your opponent joins.
- Your friend opens the same site, types the code under **Join a game**, and plays Black.
  Both tabs move to the board by themselves.
- Every move, promotion choice and cash-out is checked on the server with the same
  `js/chess.js` rules, and both players sync from `POST /api/room` (a short poll while the tab is
  visible, faster while a game is live). Illegal or out-of-turn input is ignored and the
  sender is re-synced. A stale "new game" press cannot wipe a game that has moved on.
- No undo or Mate 1 in online games. `N` asks the server for a fresh game for both sides.
- The loot tray is private: online you only see the row for your own colour, so your opponent's
  captures stay their business. Local games on one screen show both rows.
- Each tab owns its seat, so reloading or dropping off keeps your colour. If the other player
  goes quiet for ~9 seconds their seat opens up again, and the remaining player sees the code
  so it can be shared with someone else.
- On Vercel, rooms live in Upstash Redis (the **Upstash for Redis** Marketplace integration
  supplies `KV_REST_API_URL` / `KV_REST_API_TOKEN`) for 24 hours. Locally `node serve.js` keeps
  them in memory; set `CHESS_STORE=redis` with those variables in the environment to use Redis
  from local too. Without Redis credentials the function falls back to per-instance memory, which
  works for one player testing but not between two tabs on a real deployment.

## Controls

- Click or tap a piece, then a highlighted square to move (or drag it). On phones the top bar keeps
  44px touch targets and the turn / status sits on its own line underneath.
- `N` new game, `U` undo, `C` cash out, `Esc` deselect.
- Mate 1 in the top bar loads the testing board (a mate-in-one position: Ra8#). It is not
  available in online games. The same board is shown on `testing.html` and links to
  `game.html?mate=1`.
- Promotion: click the wheel or press Space/Enter/Esc to settle it.
- Click the wordmark in the top-left to go back to the home page.

## Layout

- `index.html`, `online.html`, `rules.html`, `testing.html`, `home.css`, `js/home.js` — static
  pages: landing hero, online create / join lobby, rules and controls, testing board
- `game.html`, `style.css` — the board itself
- `js/chess.js` — rules: legal moves, castling, en passant, promotion, status, cash-out
- `js/chaos.js` — capture mutations, weights, guard rules
- `js/promo.js` — wheel sectors, colour map, spin builder
- `js/pieces.js` — loads the 12 sprites, crops to the shared alpha bounds
- `js/main.js` — layout, canvas rendering, effects, input, game flow, online client
- `js/api.js` — tiny POST helper + per-tab id for the online client
- `js/rooms.js` — online rooms: four-letter codes, two seats, server-side validation; works on
  any key/value store with get/set/setNX/cas
- `js/store.js` — the stores: in-process memory and Upstash Redis over REST
- `api/room.js` — Vercel Function exposing the room service at `POST /api/room`
- `assets/pieces/*.png` — original sprites
- `serve.js` — zero-dependency static server + `POST /api/room` for online play
