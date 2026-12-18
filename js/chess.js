// Rules engine. Board is 9x9 with 1..8 in use so coordinates stay readable.
export const FILES = ["a", "b", "c", "d", "e", "f", "g", "h"];

const KNIGHT = [[1, 2], [2, 1], [2, -1], [1, -2], [-1, -2], [-2, -1], [-2, 1], [-1, 2]];
const KING = [[1, 1], [1, 0], [1, -1], [0, 1], [0, -1], [-1, 1], [-1, 0], [-1, -1]];
const BISHOP = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
const ROOK = [[1, 0], [-1, 0], [0, 1], [0, -1]];

const inBoard = (x, y) => x >= 1 && x <= 8 && y >= 1 && y <= 8;
const emptyBoard = () => Array.from({ length: 9 }, () => new Array(9).fill(null));

function copyBoard(b) {
  const n = emptyBoard();
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      const p = b[y][x];
      n[y][x] = p ? { t: p.t, c: p.c } : null;
    }
  }
  return n;
}

export function copy(s) {
  return {
    board: copyBoard(s.board),
    turn: s.turn,
    castling: { ...s.castling },
    ep: s.ep ? [s.ep[0], s.ep[1]] : null,
    halfmove: s.halfmove,
    fullmove: s.fullmove,
    history: s.history,
    status: s.status,
    winner: s.winner,
    lastMove: s.lastMove,
    lock: s.lock ? { ...s.lock } : null,
  };
}

export function newGame() {
  const s = {
    board: emptyBoard(),
    turn: "w",
    castling: { wk: true, wq: true, bk: true, bq: true },
    ep: null,
    halfmove: 0,
    fullmove: 1,
    history: [],
    status: "playing",
    winner: null,
    lastMove: null,
    lock: null,
  };
  const back = ["r", "n", "b", "q", "k", "b", "n", "r"];
  for (let x = 1; x <= 8; x++) {
    s.board[1][x] = { t: back[x - 1], c: "b" };
    s.board[2][x] = { t: "p", c: "b" };
    s.board[7][x] = { t: "p", c: "w" };
    s.board[8][x] = { t: back[x - 1], c: "w" };
  }
  return s;
}

export const isOver = (s) =>
  s.status === "checkmate" || s.status === "stalemate" || s.status === "draw";

export function findKing(s, color) {
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      const p = s.board[y][x];
      if (p && p.t === "k" && p.c === color) return [x, y];
    }
  }
  return null;
}

export function isAttacked(s, x, y, by) {
  const d = by === "w" ? -1 : 1;
  for (const dx of [-1, 1]) {
    const px = x + dx, py = y - d;
    if (inBoard(px, py)) {
      const p = s.board[py][px];
      if (p && p.c === by && p.t === "p") return true;
    }
  }
  for (const [kx, ky] of KNIGHT) {
    const nx = x + kx, ny = y + ky;
    if (inBoard(nx, ny)) {
      const p = s.board[ny][nx];
      if (p && p.c === by && p.t === "n") return true;
    }
  }
  for (const [kx, ky] of KING) {
    const nx = x + kx, ny = y + ky;
    if (inBoard(nx, ny)) {
      const p = s.board[ny][nx];
      if (p && p.c === by && p.t === "k") return true;
    }
  }
  for (const [dx, dy] of ROOK) {
    let nx = x + dx, ny = y + dy;
    while (inBoard(nx, ny)) {
      const p = s.board[ny][nx];
      if (p) {
        if (p.c === by && (p.t === "r" || p.t === "q")) return true;
        break;
      }
      nx += dx; ny += dy;
    }
  }
  for (const [dx, dy] of BISHOP) {
    let nx = x + dx, ny = y + dy;
    while (inBoard(nx, ny)) {
      const p = s.board[ny][nx];
      if (p) {
        if (p.c === by && (p.t === "b" || p.t === "q")) return true;
        break;
      }
      nx += dx; ny += dy;
    }
  }
  return false;
}

export function inCheck(s, color) {
  const k = findKing(s, color);
  if (!k) return false;
  return isAttacked(s, k[0], k[1], color === "w" ? "b" : "w");
}

function pawnMoves(s, x, y, p, out) {
  const d = p.c === "w" ? -1 : 1;
  const startRank = p.c === "w" ? 7 : 2;
  const lastRank = p.c === "w" ? 1 : 8;
  const ny = y + d;
  if (inBoard(x, ny) && !s.board[ny][x]) {
    if (ny === lastRank) {
      for (const t of ["q", "r", "b", "n"]) {
        out.push({ from: [x, y], to: [x, ny], piece: "p", color: p.c, promo: t, capture: false });
      }
    } else {
      out.push({ from: [x, y], to: [x, ny], piece: "p", color: p.c, capture: false });
      if (y === startRank && !s.board[y + 2 * d][x]) {
        out.push({ from: [x, y], to: [x, y + 2 * d], piece: "p", color: p.c, double: true });
      }
    }
  }
  for (const dx of [-1, 1]) {
    const nx = x + dx, cy = y + d;
    if (inBoard(nx, cy)) {
      const t = s.board[cy][nx];
      if (t && t.c !== p.c) {
        if (cy === lastRank) {
          for (const pt of ["q", "r", "b", "n"]) {
            out.push({ from: [x, y], to: [nx, cy], piece: "p", color: p.c, promo: pt, capture: true });
          }
        } else {
          out.push({ from: [x, y], to: [nx, cy], piece: "p", color: p.c, capture: true });
        }
      } else if (s.ep && s.ep[0] === nx && s.ep[1] === cy) {
        out.push({ from: [x, y], to: [nx, cy], piece: "p", color: p.c, capture: true, ep: true });
      }
    }
  }
}

function slideMoves(s, x, y, p, dirs, out) {
  for (const [dx, dy] of dirs) {
    let nx = x + dx, ny = y + dy;
    while (inBoard(nx, ny)) {
      const t = s.board[ny][nx];
      if (t) {
        if (t.c !== p.c) {
          out.push({ from: [x, y], to: [nx, ny], piece: p.t, color: p.c, capture: true });
        }
        break;
      }
      out.push({ from: [x, y], to: [nx, ny], piece: p.t, color: p.c, capture: false });
      nx += dx; ny += dy;
    }
  }
}

function kingMoves(s, x, y, p, out) {
  for (const [dx, dy] of KING) {
    const nx = x + dx, ny = y + dy;
    if (inBoard(nx, ny)) {
      const t = s.board[ny][nx];
      if (!t || t.c !== p.c) {
        out.push({ from: [x, y], to: [nx, ny], piece: "k", color: p.c, capture: !!t });
      }
    }
  }
  const c = p.c;
  const enemy = c === "w" ? "b" : "w";
  const homeY = c === "w" ? 8 : 1;
  if (x === 5 && y === homeY && !isAttacked(s, x, y, enemy)) {
    const rightK = c === "w" ? s.castling.wk : s.castling.bk;
    const rightQ = c === "w" ? s.castling.wq : s.castling.bq;
    const rookK = s.board[homeY][8];
    const rookQ = s.board[homeY][1];
    if (rightK && rookK && rookK.t === "r" && rookK.c === c &&
      !s.board[homeY][6] && !s.board[homeY][7] &&
      !isAttacked(s, 6, homeY, enemy) && !isAttacked(s, 7, homeY, enemy)) {
      out.push({ from: [x, y], to: [7, homeY], piece: "k", color: c, castle: "k" });
    }
    if (rightQ && rookQ && rookQ.t === "r" && rookQ.c === c &&
      !s.board[homeY][4] && !s.board[homeY][3] && !s.board[homeY][2] &&
      !isAttacked(s, 4, homeY, enemy) && !isAttacked(s, 3, homeY, enemy)) {
      out.push({ from: [x, y], to: [3, homeY], piece: "k", color: c, castle: "q" });
    }
  }
}

export function pseudoMoves(s, x, y) {
  const out = [];
  const p = s.board[y][x];
  if (!p) return out;
  if (p.t === "p") pawnMoves(s, x, y, p, out);
  else if (p.t === "n") {
    for (const [dx, dy] of KNIGHT) {
      const nx = x + dx, ny = y + dy;
      if (inBoard(nx, ny)) {
        const t = s.board[ny][nx];
        if (!t || t.c !== p.c) {
          out.push({ from: [x, y], to: [nx, ny], piece: "n", color: p.c, capture: !!t });
        }
      }
    }
  } else if (p.t === "b") slideMoves(s, x, y, p, BISHOP, out);
  else if (p.t === "r") slideMoves(s, x, y, p, ROOK, out);
  else if (p.t === "q") {
    slideMoves(s, x, y, p, BISHOP, out);
    slideMoves(s, x, y, p, ROOK, out);
  } else if (p.t === "k") kingMoves(s, x, y, p, out);
  return out;
}

function applyMove(n, move) {
  const [fx, fy] = move.from;
  const [tx, ty] = move.to;
  const p = n.board[fy][fx];
  const captured = n.board[ty][tx];
  n.board[fy][fx] = null;
  n.board[ty][tx] = p;
  if (move.ep) n.board[fy][tx] = null;
  if (move.promo) n.board[ty][tx] = { t: move.promo, c: p.c };
  if (move.castle) {
    if (move.castle === "k") {
      n.board[fy][6] = n.board[fy][8];
      n.board[fy][8] = null;
    } else {
      n.board[fy][4] = n.board[fy][1];
      n.board[fy][1] = null;
    }
  }
  if (p.t === "k") {
    if (p.c === "w") { n.castling.wk = false; n.castling.wq = false; }
    else { n.castling.bk = false; n.castling.bq = false; }
  } else if (p.t === "r") {
    if (fy === 8 && fx === 1) n.castling.wq = false;
    if (fy === 8 && fx === 8) n.castling.wk = false;
    if (fy === 1 && fx === 1) n.castling.bq = false;
    if (fy === 1 && fx === 8) n.castling.bk = false;
  }
  if (captured && captured.t === "r") {
    if (ty === 8 && tx === 1) n.castling.wq = false;
    if (ty === 8 && tx === 8) n.castling.wk = false;
    if (ty === 1 && tx === 1) n.castling.bq = false;
    if (ty === 1 && tx === 8) n.castling.bk = false;
  }
  if (p.t === "p" && Math.abs(ty - fy) === 2) n.ep = [tx, (ty + fy) / 2];
  else n.ep = null;
  if (p.t === "p" || captured) n.halfmove = 0;
  else n.halfmove = n.halfmove + 1;
  if (n.turn === "b") n.fullmove = n.fullmove + 1;
  n.turn = n.turn === "w" ? "b" : "w";
}

const applyRaw = (s, move) => {
  const n = copy(s);
  applyMove(n, move);
  return n;
};

export function legalMoves(s, x, y) {
  const p = s.board[y][x];
  if (!p || p.c !== s.turn) return [];
  const out = [];
  for (const m of pseudoMoves(s, x, y)) {
    const n = applyRaw(s, m);
    if (!inCheck(n, p.c)) out.push(m);
  }
  return out;
}

function moveName(s, m) {
  const p = s.board[m.from[1]][m.from[0]];
  if (m.castle) return m.castle === "k" ? "O-O" : "O-O-O";
  let out = "";
  if (p.t !== "p") {
    out = p.t.toUpperCase();
    let ambiguous = false, sameFile = false, sameRank = false;
    for (let y = 1; y <= 8; y++) {
      for (let x = 1; x <= 8; x++) {
        const q = s.board[y][x];
        if (q && q.c === p.c && q.t === p.t && !(x === m.from[0] && y === m.from[1])) {
          for (const lm of legalMoves(s, x, y)) {
            if (lm.to[0] === m.to[0] && lm.to[1] === m.to[1]) {
              ambiguous = true;
              if (x === m.from[0]) sameFile = true;
              if (y === m.from[1]) sameRank = true;
            }
          }
        }
      }
    }
    if (ambiguous) {
      if (!sameFile) out += FILES[m.from[0] - 1];
      else if (!sameRank) out += String(9 - m.from[1]);
      else out += FILES[m.from[0] - 1] + String(9 - m.from[1]);
    }
  } else if (m.capture) {
    out = FILES[m.from[0] - 1];
  }
  if (m.capture) out += "x";
  out += FILES[m.to[0] - 1] + String(9 - m.to[1]);
  if (m.promo) out += "=" + m.promo.toUpperCase();
  return out;
}

function insufficientMaterial(s) {
  const pieces = [];
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      if (s.board[y][x]) pieces.push(s.board[y][x]);
    }
  }
  if (pieces.length <= 2) return true;
  if (pieces.length === 3) {
    return pieces.some((p) => p.t === "n" || p.t === "b");
  }
  return false;
}

function sideHasMoves(s, color) {
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      const p = s.board[y][x];
      if (p && p.c === color && legalMoves(s, x, y).length > 0) return true;
    }
  }
  return false;
}

function setStatus(n) {
  const opp = n.turn;
  const chk = inCheck(n, opp);
  n.winner = null;
  if (!sideHasMoves(n, opp)) {
    if (chk) {
      n.status = "checkmate";
      n.winner = opp === "w" ? "b" : "w";
      return "#";
    }
    n.status = "stalemate";
    return "";
  }
  if (chk) {
    n.status = "check";
    return "+";
  }
  if (n.halfmove >= 100 || insufficientMaterial(n)) {
    n.status = "draw";
    return "";
  }
  n.status = "playing";
  return "";
}

export const recompute = (n) => setStatus(n);

export function makeMove(s, move) {
  const n = copy(s);
  n.history = s.history.slice();
  let name = moveName(s, move);
  applyMove(n, move);
  name += setStatus(n);
  n.lastMove = move;
  n.history.push({ state: s, move, san: name });
  return { game: n, san: name };
}

// Cash out: turn the piece on (x, y) into as many pawns as fit in the nearest
// empty squares. Pure — returns the new state or the reason it was refused.
export const CASH = { q: 9, r: 5, b: 3, n: 3 };
const PIECE_WORD = { p: "Pawn", r: "Rook", n: "Knight", b: "Bishop", q: "Queen", k: "King" };

export function cashOut(s, x, y) {
  if (isOver(s)) return { ok: false, error: "" };
  const p = s.board[y] && s.board[y][x];
  if (!p || p.c !== s.turn) return { ok: false, error: "Pick a piece to cash out." };
  const count = CASH[p.t];
  if (!count) {
    return {
      ok: false,
      error: "The " + (PIECE_WORD[p.t] || "piece").toLowerCase() + " has no cash value.",
    };
  }
  const lock = s.lock;
  if (lock && lock.side === s.turn && !(x === lock.x && y === lock.y)) {
    return { ok: false, error: "Only the bonded piece may act." };
  }

  const empties = [];
  for (let ey = 1; ey <= 8; ey++) {
    for (let ex = 1; ex <= 8; ex++) {
      if (!s.board[ey][ex] && !(ex === x && ey === y)) {
        empties.push({ x: ex, y: ey, d: Math.max(Math.abs(ex - x), Math.abs(ey - y)) });
      }
    }
  }
  if (empties.length === 0) return { ok: false, error: "No room to cash out." };
  empties.sort((a, b) => (a.d - b.d) || (a.y - b.y) || (a.x - b.x));

  const n = copy(s);
  n.history = s.history.slice();
  const place = Math.min(count, empties.length);
  n.board[y][x] = null;
  for (let i = 0; i < place; i++) {
    n.board[empties[i].y][empties[i].x] = { t: "p", c: p.c };
  }
  if (inCheck(n, p.c)) return { ok: false, error: "That would expose your king." };

  if (p.t === "r") {
    if (y === 8 && x === 1) n.castling.wq = false;
    if (y === 8 && x === 8) n.castling.wk = false;
    if (y === 1 && x === 1) n.castling.bq = false;
    if (y === 1 && x === 8) n.castling.bk = false;
  }
  if (s.turn === "b") n.fullmove += 1;
  n.turn = s.turn === "w" ? "b" : "w";
  n.halfmove += 1;
  const mark = recompute(n);
  const move = { from: [x, y], to: [x, y], cash: true };
  n.lastMove = move;
  const san = p.t.toUpperCase() + "=" + place + "P" + mark;
  n.history.push({ state: s, move, san });
  const message = (PIECE_WORD[p.t] || "Piece") + " cashed out for " + place +
    " pawn" + (place === 1 ? "" : "s") + ".";
  return { ok: true, game: n, piece: p.t, place, san, message };
}
