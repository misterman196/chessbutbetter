import * as Chess from "./chess.js";

export const CHANCE = 1.0;
export const QUEEN_CHANCE = 0.02;

const NAMES = { p: "pawn", r: "rook", n: "knight", b: "bishop", q: "queen", k: "king" };
const MORPHS = ["q", "r", "b", "n", "p"];

const label = (t) => NAMES[t] || String(t);
const sq = (x, y) => Chess.FILES[x - 1] + String(9 - y);
const sideName = (c) => (c === "w" ? "White" : "Black");
const rand = (n) => Math.floor(Math.random() * n);

const pick = (list) => (list.length === 0 ? null : list[rand(list.length)]);

function emptySquares(g) {
  const list = [];
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      if (!g.board[y][x]) list.push([x, y]);
    }
  }
  return list;
}

function emptyNear(g, cx, cy, minD, maxD) {
  const list = [];
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      if (!g.board[y][x]) {
        const d = Math.max(Math.abs(x - cx), Math.abs(y - cy));
        if (d >= minD && d <= maxD) list.push([x, y]);
      }
    }
  }
  return pick(list);
}

const capturer = (g, c) => g.board[c.to[1]][c.to[0]];

function giftQueen(g, c) {
  const side = c.capC;
  const target = emptyNear(g, c.capX, c.capY, 1, 2);
  if (!target) return null;
  g.board[target[1]][target[0]] = { t: "q", c: side };
  return "Coronation! " + sideName(side) + " is handed a new queen on " + sq(target[0], target[1]) + ".";
}

const EVENTS = [];

EVENTS.push({
  id: "mutiny", weight: 20,
  run(g, c) {
    const mover = capturer(g, c);
    if (!mover || mover.t === "k") return null;
    g.board[c.to[1]][c.to[0]] = null;
    g.board[c.capY][c.capX] = { t: c.capT, c: c.capC };
    return "Mutiny! The " + label(c.capT) + " strikes back and takes the " + label(mover.t) + ".";
  },
});

EVENTS.push({
  id: "detonation", weight: 14,
  run(g, c) {
    let killed = 0;
    for (let y = Math.max(1, c.capY - 1); y <= Math.min(8, c.capY + 1); y++) {
      for (let x = Math.max(1, c.capX - 1); x <= Math.min(8, c.capX + 1); x++) {
        const p = g.board[y][x];
        if (p && p.t !== "k") {
          g.board[y][x] = null;
          killed++;
        }
      }
    }
    if (killed === 0) return null;
    return "Detonation! The " + label(c.capT) + " explodes and takes " + killed +
      " piece" + (killed === 1 ? "" : "s") + " with it.";
  },
});

EVENTS.push({
  id: "clone", weight: 12,
  run(g, c) {
    const target = emptyNear(g, c.capX, c.capY, 1, 1);
    if (!target) return null;
    g.board[target[1]][target[0]] = { t: c.capT, c: c.capC };
    return "Clone! A " + sideName(c.capC) + " " + label(c.capT) + " reappears on " +
      sq(target[0], target[1]) + ".";
  },
});

EVENTS.push({
  id: "revenant", weight: 12,
  run(g, c) {
    const target = emptyNear(g, c.capX, c.capY, 2, 2) || emptyNear(g, c.capX, c.capY, 1, 1);
    if (!target) return null;
    g.board[target[1]][target[0]] = { t: "p", c: c.capC };
    return "Revenant! The " + label(c.capT) + " rises again as a " + sideName(c.capC) +
      " pawn on " + sq(target[0], target[1]) + ".";
  },
});

EVENTS.push({
  id: "warp", weight: 16,
  run(g, c) {
    const mover = capturer(g, c);
    if (!mover) return null;
    const target = pick(emptySquares(g));
    if (!target) return null;
    g.board[c.to[1]][c.to[0]] = null;
    g.board[target[1]][target[0]] = mover;
    return "Warp! The " + label(mover.t) + " is thrown across the board to " + sq(target[0], target[1]) + ".";
  },
});

EVENTS.push({
  id: "morph", weight: 12,
  run(g, c) {
    const mover = capturer(g, c);
    if (!mover) return null;
    const opts = MORPHS.filter((t) => t !== mover.t);
    const t = pick(opts);
    if (!t) return null;
    const old = mover.t;
    mover.t = t;
    return "Mutation! The " + label(old) + " becomes a " + label(t) + ".";
  },
});

EVENTS.push({
  id: "defect", weight: 12,
  run(g, c) {
    const mover = capturer(g, c);
    if (!mover) return null;
    mover.c = mover.c === "w" ? "b" : "w";
    return "Defection! The " + label(mover.t) + " switches to " + sideName(mover.c) + ".";
  },
});

EVENTS.push({
  id: "bond", weight: 12,
  run(g, c) {
    const mover = capturer(g, c);
    if (!mover || g.lock) return null;
    const saved = g.turn;
    g.turn = mover.c;
    const canMove = Chess.legalMoves(g, c.to[0], c.to[1]).length > 0;
    g.turn = saved;
    if (!canMove) return null;
    const turns = 2 + rand(2);
    g.lock = { side: mover.c, x: c.to[0], y: c.to[1], turns };
    return "Bond! " + sideName(mover.c) + " may only move the " + label(mover.t) + " on " +
      sq(c.to[0], c.to[1]) + " for the next " + turns + " turn" + (turns === 1 ? "" : "s") + ".";
  },
});

const totalWeight = EVENTS.reduce((a, e) => a + e.weight, 0);

function pickEvent(skipId) {
  for (let i = 0; i < 6; i++) {
    const r = Math.random() * totalWeight;
    let acc = 0;
    for (const e of EVENTS) {
      acc += e.weight;
      if (r <= acc) {
        if (e.id !== skipId) return e;
        break;
      }
    }
  }
  return EVENTS[0];
}

const kingsAlive = (g) => Chess.findKing(g, "w") && Chess.findKing(g, "b");

function attempt(fn, g, ctx) {
  try {
    return fn(g, ctx);
  } catch {
    return null;
  }
}

// Mutates g.board in place. Rolls back to `base` when an event would leave
// the mover in check or a king off the board.
export function apply(g, ctx) {
  if (Math.random() > CHANCE) return null;
  const moverC = ctx.moverC || (ctx.capC === "w" ? "b" : "w");
  ctx.moverC = moverC;
  const base = Chess.copy(g);

  if (Math.random() < QUEEN_CHANCE) {
    const msg = attempt(giftQueen, g, ctx);
    if (msg && kingsAlive(g) && !Chess.inCheck(g, moverC)) return msg;
    g.board = Chess.copy(base).board;
  }

  let skipId = null;
  for (let i = 0; i < 10; i++) {
    const e = pickEvent(skipId);
    const trial = Chess.copy(base);
    g.board = trial.board;
    const msg = attempt(e.run, g, ctx);
    if (msg && kingsAlive(g) && !Chess.inCheck(g, moverC)) return msg;
    skipId = e.id;
  }
  g.board = Chess.copy(base).board;
  return null;
}

// The inventory draws from this list; the apply() above stays unused for now.
export const ITEMS = EVENTS.map((e) => ({ id: e.id, name: e.id.toUpperCase() }));
