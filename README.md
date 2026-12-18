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

Open http://localhost:8123 — `index.html` is the home page, the board lives at `game.html`
(`http://localhost:8123/game.html`). The same server also hosts online play on a WebSocket at
`/ws` (still zero dependencies); it prints your LAN address on startup so a friend on the same
network can open it too. Any static server can serve the offline game (`python -m http.server`),
but online play needs `node serve.js` or another host that can run it.

## Online

- Home page → **Play online** → **Create a game**. You get a four-letter code (no I or O) and
  play White. Nothing happens on the board until your opponent joins.
- Your friend opens the same site, types the code under **Enter a code**, and plays Black.
  Both tabs move to the board by themselves.
- Every move, promotion choice and cash-out is checked on the server with the same
  `js/chess.js` rules, then broadcast to both players. Illegal or out-of-turn input is ignored
  and the sender is re-synced.
- No undo or Mate 1 in online games. `N` asks the server for a fresh game for both sides.
- If someone drops out, their seat stays open and the other player sees the code so they can
  share it again; rejoining with the code (or just reconnecting the tab) reclaims the seat.
- Rooms live in the server's memory, so restarting `node serve.js` clears them. Static hosts
  such as GitHub Pages cannot run the WebSocket server.

## Controls

- Click a piece, click a highlighted square to move (or drag it).
- `N` new game, `U` undo, `C` cash out, `Esc` deselect.
- Mate 1 loads a mate-in-one position (Ra8#).
- Promotion: click the wheel or press Space/Enter/Esc to settle it.
- Click the wordmark in the top-left to go back to the home page.

## Layout

- `index.html`, `home.css`, `js/home.js` — home page: how it works, controls, and the online
  create / join lobby
- `game.html`, `style.css` — the board itself
- `js/chess.js` — rules: legal moves, castling, en passant, promotion, status, cash-out
- `js/chaos.js` — capture mutations, weights, guard rules
- `js/promo.js` — wheel sectors, colour map, spin builder
- `js/pieces.js` — loads the 12 sprites, crops to the shared alpha bounds
- `js/main.js` — layout, canvas rendering, effects, input, game flow, online client
- `js/ws.js` — minimal server-side WebSocket (RFC 6455) for Node, no npm package
- `js/rooms.js` — online rooms: four-letter codes, two seats, server-side validation
- `assets/pieces/*.png` — original sprites
- `serve.js` — zero-dependency static server + `/ws` endpoint for online play
