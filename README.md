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

Open http://localhost:8123 (any static server works: `python -m http.server`).

## Controls

- Click a piece, click a highlighted square to move.
- `N` new game, `U` undo, `C` cash out, `Esc` deselect.
- Mate 1 loads a mate-in-one position (Ra8#).
- Promotion: click the wheel or press Space/Enter/Esc to settle it.

## Layout

- `index.html`, `style.css`
- `js/chess.js` — rules: legal moves, castling, en passant, promotion, status
- `js/chaos.js` — capture mutations, weights, guard rules
- `js/promo.js` — wheel sectors, colour map, spin builder
- `js/pieces.js` — loads the 12 sprites, crops to the shared alpha bounds
- `js/main.js` — layout, canvas rendering, effects, input, game flow
- `assets/pieces/*.png` — original sprites
- `serve.js` — zero-dependency static server
