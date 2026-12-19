import * as Chess from "./chess.js";
import { ITEMS } from "./chaos.js";
import { loadPieces, drawPiece } from "./pieces.js";
import { WHEEL, WHEEL_TOTAL, SECTORS, PIECE_COL, sectorArc, buildSpin } from "./promo.js";
import { api, clientId, Unreachable } from "./api.js";

// Palette matches the home page: warm paper, dark ink, deep green for the
// main actions, a little oxblood for cash and errors. Flat, no hard shadows.
const COL = {
  paper: [0.961, 0.945, 0.902],
  paper2: [0.925, 0.902, 0.847],
  paperTop: [0.984, 0.973, 0.945],
  ink: [0.106, 0.098, 0.086],
  inkSoft: [0.424, 0.400, 0.357],
  green: [0.176, 0.322, 0.247],
  greenDark: [0.137, 0.259, 0.196],
  ox: [0.541, 0.200, 0.153],
  oxDark: [0.45, 0.165, 0.125],
  light: [0.929, 0.898, 0.824],
  dark: [0.424, 0.518, 0.412],
  sel: [0.914, 0.769, 0.353, 0.55],
  last: [0.914, 0.769, 0.353, 0.28],
  check: [0.72, 0.22, 0.15, 0.32],
  dot: [0.106, 0.098, 0.086, 0.30],
  line: [0.106, 0.098, 0.086, 0.16],
};

const PIECE_NAMES = { p: "Pawn", r: "Rook", n: "Knight", b: "Bishop", q: "Queen", k: "King" };
const SERIF = 'Georgia, "Times New Roman", Times, serif';
const SANS = 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif';
const MONO = '"Cascadia Mono", Consolas, "SF Mono", Menlo, monospace';

const canvas = document.getElementById("board");
const ctx = canvas.getContext("2d");
const view = { w: 1, h: 1, dpr: 1 };

let L = null;
let game = Chess.newGame();
let inv = emptyInv();
let sel = null;
let selMoves = [];
let fx = [];
let toast = null;
let promo = null;
let lastPromoRot = null;
let hover = null;
let drag = null;
let pointer = { x: -1, y: -1 };

// ---------- online ----------
//
// Transport: POST /api/room, one request at a time (polls and actions share a
// queue so a stale poll can never overwrite a move that was just made). The
// server owns the rules; the client applies moves optimistically, then
// hydrates from the server's answer.

const net = {
  active: false,
  code: null,
  color: null, // "w" | "b" once the server has seated us
  cid: clientId(),
  status: "idle", // connecting | waiting | playing | reconnecting | error
  opponent: false,
  error: "",
  rev: -1,
  timer: null,
  fails: 0,
  resync: false,
  stopped: false,
  chain: Promise.resolve(),
};

// Serialises all online requests for this tab.
function onlineCall(msg, opts) {
  const run = () => api(msg, opts);
  const p = net.chain.then(run, run);
  net.chain = p.then(() => {}, () => {});
  return p;
}

function sendNet(obj) {
  if (!net.active || net.stopped) return;
  const full = { ...obj, code: net.code, seat: net.color, cid: net.cid };
  if (obj.type === "new") full.rev = net.rev;
  onlineCall(full).then(onReply, onNetDown);
}

function onReply(msg) {
  if (!msg || net.stopped) return;
  if (msg.type === "error") {
    net.status = "error";
    net.error = msg.message || "Something went wrong.";
    clearTimeout(net.timer);
    return;
  }
  if (msg.type === "sync") {
    net.fails = 0;
    applySync(msg);
    schedulePoll();
  }
}

function onNetDown() {
  if (net.stopped) return;
  net.fails += 1;
  net.resync = true; // the request may or may not have reached the server
  if (net.status !== "error") net.status = "reconnecting";
  schedulePoll();
}

function applySync(r) {
  net.opponent = !!r.opponent;
  if (net.status !== "error") net.status = net.opponent ? "playing" : "waiting";
  if (r.state && typeof r.rev === "number" && r.rev !== net.rev) {
    const fresh = net.rev >= 0; // events only make sense after the first snapshot
    net.rev = r.rev;
    hydrate(r.state, r.sans);
    clearFX();
    if (r.reset) {
      inv = emptyInv();
      lastPromoRot = null;
      say("New game.");
    } else if (fresh && r.move && r.move.by !== net.color) {
      if (r.move.capture) spawnCapture(r.move.capture[0], r.move.capture[1]);
      if (r.move.wheel) {
        const name = (PIECE_NAMES[r.move.wheel.t] || r.move.wheel.t).toLowerCase();
        say("Opponent's pawn became a " + name + " (" +
          Math.floor(r.move.wheel.prob * 100 + 0.5) + "%).");
      }
    } else if (fresh && r.cash && r.cash.by !== net.color) {
      spawnCapture(r.cash.from[0], r.cash.from[1]);
      say(r.cash.message);
    }
  }
}

function schedulePoll(ms) {
  clearTimeout(net.timer);
  if (!net.active || net.stopped || net.status === "error") return;
  const delay = ms ?? (net.fails > 0
    ? Math.min(4000, 1200 + net.fails * 600)
    : document.hidden ? 1500 : 650);
  net.timer = setTimeout(pollNet, delay);
}

async function pollNet() {
  clearTimeout(net.timer);
  if (!net.active || net.stopped || net.status === "error") return;
  let wasDown = net.fails > 0;
  try {
    if (net.resync) net.rev = -1;
    const r = await onlineCall({
      type: "poll", code: net.code, seat: net.color, cid: net.cid, rev: net.rev,
    });
    if (net.stopped) return;
    if (r.type === "error") { onReply(r); return; }
    net.resync = false;
    net.fails = 0;
    applySync(r);
    if (wasDown) say("Reconnected.");
  } catch (err) {
    if (!(err instanceof Unreachable)) throw err;
    net.fails += 1;
    if (net.status !== "error") net.status = "reconnecting";
  }
  schedulePoll();
}

async function joinNet() {
  net.status = "connecting";
  try {
    const msg = { type: "join", code: net.code, cid: net.cid };
    if (net.color) msg.as = net.color;
    const r = await onlineCall(msg);
    if (net.stopped) return;
    if (r.type === "error") { onReply(r); return; }
    if (r.type !== "joined") return;
    net.color = r.color;
    net.opponent = !!r.opponent;
    net.status = net.opponent ? "playing" : "waiting";
    net.rev = r.rev;
    net.fails = 0;
    hydrate(r.state, r.sans);
    inv = emptyInv();
    clearFX();
    if (!net.opponent) say("Code " + net.code + " — waiting for opponent.");
    schedulePoll();
  } catch (err) {
    if (!(err instanceof Unreachable)) throw err;
    net.fails += 1;
    net.status = "reconnecting";
    schedulePoll();
  }
}

function startOnline(code, seat) {
  net.active = true;
  net.code = code;
  net.color = seat || null;
  joinNet();
}

function leaveNet() {
  net.stopped = true;
  clearTimeout(net.timer);
  if (net.active) {
    onlineCall({ type: "leave", code: net.code, cid: net.cid, seat: net.color }, { keepalive: true }).catch(() => {});
  }
  window.location.href = "index.html";
}

function netCanMove() {
  return net.status === "playing" && net.opponent && net.color === game.turn && !Chess.isOver(game);
}

function onlineStateLabel() {
  if (net.status === "connecting") return "connecting…";
  if (net.status === "reconnecting") return "reconnecting…";
  if (net.status === "error") return net.error;
  if (net.status === "playing" && net.opponent) return "opponent connected";
  if (net.status === "waiting") return "waiting for opponent";
  return "";
}

function onlineStateShort() {
  if (net.status === "connecting") return "connecting";
  if (net.status === "reconnecting") return "reconnecting";
  if (net.status === "error") return net.error;
  if (net.status === "playing" && net.opponent) return "playing";
  if (net.status === "waiting") return "waiting";
  return "";
}

function onlineStrip() {
  const side = net.color === "w" ? "White" : net.color === "b" ? "Black" : "…";
  return "Online · Code " + net.code + " · You are " + side + " · " + onlineStateLabel();
}

function onlineStripShort() {
  const side = net.color === "w" ? "White" : net.color === "b" ? "Black" : "…";
  return "Code " + net.code + " · " + side + " · " + onlineStateShort();
}

// Replace the local game with the server's snapshot. History states and the
// loot tray are local-only niceties, so the snapshot carries just the SANs.
function hydrate(st, sans) {
  const board = Array.from({ length: 9 }, () => new Array(9).fill(null));
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      const p = st.board[y] && st.board[y][x];
      board[y][x] = p ? { t: p.t, c: p.c } : null;
    }
  }
  const lm = st.lastMove
    ? {
      from: [st.lastMove.from[0], st.lastMove.from[1]],
      to: [st.lastMove.to[0], st.lastMove.to[1]],
      ...(st.lastMove.cash ? { cash: true } : {}),
    }
    : null;
  game = {
    board,
    turn: st.turn,
    castling: { ...st.castling },
    ep: st.ep ? [st.ep[0], st.ep[1]] : null,
    halfmove: st.halfmove,
    fullmove: st.fullmove,
    history: (sans || []).map((s) => ({ san: s })),
    status: st.status,
    winner: st.winner,
    lastMove: lm,
    lock: st.lock ? { ...st.lock } : null,
  };
  clearSel();
  drag = null;
  promo = null;
}

// ---------- helpers ----------

const rgb = (c, a) =>
  a === undefined || c.length === 4
    ? `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${c[3] ?? 1})`
    : `rgba(${Math.round(c[0] * 255)},${Math.round(c[1] * 255)},${Math.round(c[2] * 255)},${a})`;

const fill = (c, a) => { ctx.fillStyle = rgb(c, a); };

function roundRect(x, y, w, h, r) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  if (ctx.roundRect) {
    ctx.roundRect(x, y, w, h, rr);
    return;
  }
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

function setFont(px, weight = 400, family = SERIF, style = "", ls = 0) {
  ctx.font = `${style ? style + " " : ""}${weight} ${px}px ${family}`;
  ctx.letterSpacing = ls ? `${ls}px` : "0px";
}

function textW(text, px, weight = 400, family = SERIF, style = "", ls = 0) {
  setFont(px, weight, family, style, ls);
  return ctx.measureText(text).width;
}

function fitPx(text, px, maxW, weight = 400, family = SERIF, style = "", ls = 0) {
  let size = px;
  for (let i = 0; i < 4; i++) {
    const w = textW(text, size, weight, family, style, ls);
    if (w <= maxW || w <= 0) return size;
    size = Math.max(8, Math.floor((size * maxW) / w * 0.98));
  }
  return size;
}

function textAt(text, px, x, y, c, weight = 400, align = "left", family = SERIF, style = "", ls = 0) {
  setFont(px, weight, family, style, ls);
  ctx.fillStyle = rgb(c);
  ctx.textAlign = align;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x, y);
  ctx.textAlign = "left";
  ctx.textBaseline = "alphabetic";
  ctx.letterSpacing = "0px";
}

const isLight = (x, y) => (x + y) % 2 === 1;

function inside(r, x, y) {
  return x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h;
}

const sqPos = (x, y) => [L.x + (x - 1) * L.sq, L.y + (y - 1) * L.sq];

// 1x5 inventory per side. Slots hold ability items; nothing fires on capture.
function emptyInv() {
  return { w: Array(5).fill(null), b: Array(5).fill(null) };
}

function snapshotInv() {
  const bag = (b) => b.map((it) => (it ? { ...it, age: 99 } : null));
  return { w: bag(inv.w), b: bag(inv.b) };
}

function addLoot(side) {
  const bag = inv[side];
  const slot = bag.findIndex((it) => !it);
  if (slot === -1) return;
  const pick = ITEMS[Math.floor(Math.random() * ITEMS.length)];
  bag[slot] = { id: pick.id, name: pick.name, age: 0 };
}

// ---------- layout ----------

function layout() {
  const W = view.w, H = view.h;
  // Phones get a shorter bar, a line for the turn/status under it, and
  // slightly larger touch targets. Wider screens keep the status inline.
  const compact = W < 620;
  const barH = compact ? 56 : Math.max(54, Math.floor(H * 0.082));
  const statusH = compact ? 32 : 0;
  // Online games add a thin strip under the bar (code, seat, connection).
  const stripH = net.active ? Math.max(24, Math.min(28, Math.round(H * 0.03))) : 0;
  const top = barH + statusH + stripH;
  const edge = compact ? 4 : Math.max(14, Math.floor(W * 0.02));
  const wide = !compact && W > (H - top) * 1.25;
  const panelW = wide ? Math.min(340, Math.floor(W * 0.28)) : 0;
  // Phones let the board use nearly the full width with a small margin.
  const areaW = compact ? W - edge * 2 : W - panelW;

  // inventory tray band under the board (online only shows your own row,
  // local play shares the screen so both sides are shown)
  const rowH = compact
    ? Math.max(20, Math.min(26, Math.round(H * 0.03)))
    : Math.max(18, Math.min(30, Math.round(H * 0.038)));
  const vgap = Math.max(5, Math.round(rowH * 0.3));
  const trayRows = net.active ? 1 : 2;
  const trayH = rowH * trayRows + vgap * (trayRows + 1);

  const areaH = H - top - trayH;
  let sq = Math.floor(Math.min(areaW, areaH) / 8);
  if (sq < 8) sq = 8;
  const size = sq * 8;
  const bx = compact ? Math.floor((W - size) / 2) : Math.floor((areaW - size) / 2);
  // Phones sit the board just under the bar and keep the tray with it rather
  // than floating both in the middle of a tall screen.
  const by = compact
    ? top + Math.min(120, Math.max(8, Math.floor((areaH - size) / 2)))
    : top + Math.floor((areaH - size) / 2);

  // Online has no label column: the single row is already your own tray.
  const labW = net.active ? 0 : Math.round(rowH * (compact ? 1.85 : 1.75));
  const cgap = Math.max(3, Math.round(rowH * 0.18));
  const cellW = Math.max(8, Math.floor((size - labW - cgap * 4) / 5));
  const tray = {
    x: bx, y: by + size + vgap,
    labW, rowH, cgap, vgap, cellW, step: cellW + cgap,
  };

  const gap = compact ? 6 : Math.max(8, Math.floor(W * 0.01));
  const bw = compact
    ? Math.min(88, Math.max(54, Math.floor((W - edge * 2 - gap * 2 - 84) / 3)))
    : Math.max(68, Math.floor(W * 0.085));
  const bh = compact ? 44 : Math.max(36, Math.min(42, Math.floor(barH * 0.64)));
  const btY = Math.floor((barH - bh) / 2);
  const newX = W - edge - bw;
  const mateX = newX - bw - gap;
  const cashX = mateX - bw - gap;

  return {
    W, H, top, barH, statusH, stripH, compact, wide,
    panelW, panelX: W - panelW,
    x: bx, y: by, sq, size, tray,
    newR: { x: newX, y: btY, w: bw, h: bh },
    mateR: { x: mateX, y: btY, w: bw, h: bh },
    cashR: { x: cashX, y: btY, w: bw, h: bh },
    fontS: compact ? 14 : Math.max(14, Math.min(18, Math.round(H * 0.026))),
    fontM: compact ? 15 : Math.max(15, Math.min(20, Math.round(H * 0.03))),
    fontB: Math.max(18, Math.min(28, Math.floor(H * 0.05))),
  };
}

// ---------- state queries ----------

function lockActive() {
  const lock = game.lock;
  return !!lock && lock.side === game.turn && !Chess.isOver(game);
}

function fixLock() {
  const lock = game.lock;
  if (!lock) return;
  const p = game.board[lock.y][lock.x];
  if (!p || p.c !== lock.side) {
    game.lock = null;
    return;
  }
  if (lock.side === game.turn && Chess.legalMoves(game, lock.x, lock.y).length === 0) {
    game.lock = null;
  }
}

function canCash() {
  if (!sel || Chess.isOver(game)) return false;
  if (net.active && !netCanMove()) return false;
  const p = game.board[sel.y][sel.x];
  if (!p || p.c !== game.turn || !Chess.CASH[p.t]) return false;
  const lock = game.lock;
  if (lock && lock.side === game.turn && !(sel.x === lock.x && sel.y === lock.y)) return false;
  return true;
}

function statusText() {
  if (net.active) {
    if (net.status === "connecting") return "Connecting…";
    if (net.status === "reconnecting") return "Reconnecting…";
    if (net.status === "error") return net.error;
    if (net.status === "waiting" || !net.opponent) return "Code " + net.code + " — waiting for opponent";
  }
  let txt;
  if (game.status === "checkmate") {
    txt = game.winner === "w" ? "Checkmate — White wins" : "Checkmate — Black wins";
  } else if (game.status === "stalemate") {
    txt = "Stalemate — draw";
  } else if (game.status === "draw") {
    txt = "Draw";
  } else if (game.status === "check") {
    txt = (game.turn === "w" ? "White" : "Black") + " is in check";
  } else {
    txt = (game.turn === "w" ? "White" : "Black") + " to move";
  }
  const lock = game.lock;
  if (lock && lock.side === game.turn && !Chess.isOver(game)) {
    const p = game.board[lock.y][lock.x];
    if (p) {
      txt += " · only the " + (PIECE_NAMES[p.t] || "piece").toLowerCase() + " on " +
        Chess.FILES[lock.x - 1] + String(9 - lock.y) + " (" + lock.turns + ")";
    }
  }
  return txt;
}

function resultInfo() {
  if (game.status === "checkmate") {
    let sub = game.winner === "w" ? "White wins" : "Black wins";
    if (net.active && net.color) sub = game.winner === net.color ? "You win" : "You lose";
    return ["Checkmate", sub];
  }
  if (game.status === "stalemate") return ["Stalemate", "Draw"];
  if (game.status === "draw") return ["Draw", "Insufficient material"];
  return null;
}

// ---------- drawing ----------

function drawButton(r, label, kind) {
  const hot = pointer.x >= 0 && inside(r, pointer.x, pointer.y);
  const radius = Math.min(9, r.h * 0.24);
  let bg = null, fg = COL.ink, stroke = null;
  if (kind === "solid") {
    bg = hot ? COL.greenDark : COL.green;
    fg = COL.paperTop;
  } else if (kind === "accent") {
    bg = hot ? COL.oxDark : COL.ox;
    fg = COL.paperTop;
  } else if (kind === "off") {
    stroke = [COL.ink[0], COL.ink[1], COL.ink[2], 0.16];
    fg = COL.inkSoft;
  } else {
    stroke = hot ? COL.ink : [COL.ink[0], COL.ink[1], COL.ink[2], 0.3];
    if (hot) bg = COL.paperTop;
    fg = COL.ink;
  }

  if (bg) {
    fill(bg);
    roundRect(r.x, r.y, r.w, r.h, radius);
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = rgb(stroke);
    ctx.lineWidth = 1;
    roundRect(r.x + 0.5, r.y + 0.5, r.w - 1, r.h - 1, radius);
    ctx.stroke();
  }

  const px = fitPx(label, Math.max(13, Math.min(15, Math.round(r.h * 0.36))), r.w * 0.74, 600, SANS);
  textAt(label, px, r.x + r.w / 2, r.y + r.h / 2 + 0.5, fg, 600, "center", SANS);
}

function drawTopBar() {
  const barH = L.barH;
  fill(COL.paperTop);
  ctx.fillRect(0, 0, L.W, barH);
  fill(COL.ink, 0.13);
  ctx.fillRect(0, barH - 1, L.W, 1);

  const pad = L.compact ? 12 : Math.max(16, Math.floor(L.W * 0.02));
  const midY = barH / 2;
  const brandPx = L.compact ? 21 : Math.max(20, Math.min(27, Math.round(barH * 0.42)));
  const tw = textW("Chess", brandPx, 700);
  const brandEnd = pad + tw;
  textAt("Chess", brandPx, pad, midY + 0.5, COL.ink, 700);

  let titleEnd = brandEnd;
  if (!L.compact) {
    const subPx = Math.round(brandPx * 0.54);
    const subW = textW("but better", subPx, 400, SERIF, "italic");
    textAt("but better", subPx, brandEnd + subPx * 0.75, midY + brandPx * 0.2,
      COL.green, 400, "left", SERIF, "italic");
    titleEnd = brandEnd + subPx * 0.75 + subW;
  }

  // the wordmark is the way home
  const room = L.cashR.x - 8;
  L.homeR = { x: 0, y: 0, w: Math.max(0, Math.min(titleEnd + pad, room)), h: barH };
  if (!promo && pointer.x >= 0 && pointer.y >= 0 && inside(L.homeR, pointer.x, pointer.y)) {
    fill(COL.green);
    ctx.fillRect(pad, midY + brandPx * 0.56, Math.min(tw, Math.max(0, room - pad)), 2);
  }

  drawButton(L.cashR, "Cash", canCash() ? "accent" : "off");
  drawButton(L.mateR, "Mate 1", "ghost");
  drawButton(L.newR, "New", "solid");

  // On phones the turn / status line sits under the bar so the buttons and
  // wordmark keep their size; on wide screens it sits between them.
  let stripTop = barH;
  if (L.compact) {
    fill(COL.paperTop);
    ctx.fillRect(0, barH, L.W, L.statusH);
    fill(COL.ink, 0.08);
    ctx.fillRect(0, barH + L.statusH - 1, L.W, 1);
    const txt = statusText();
    const px = fitPx(txt, 14, L.W - pad * 2, 500, SANS);
    textAt(txt, px, L.W / 2, barH + L.statusH / 2 + 0.5, COL.ink, 500, "center", SANS);
    stripTop = barH + L.statusH;
  } else {
    const avail = L.cashR.x - titleEnd - Math.max(28, L.W * 0.03);
    if (avail > 60) {
      const txt = statusText();
      const px = fitPx(txt, Math.max(14, Math.min(19, Math.round(barH * 0.31))), avail, 500, SANS);
      textAt(txt, px, (titleEnd + L.cashR.x) / 2, midY + 0.5, COL.ink, 500, "center", SANS);
    }
  }

  if (L.stripH) {
    const sy = stripTop + L.stripH / 2 + 0.5;
    fill(COL.paper2);
    ctx.fillRect(0, stripTop, L.W, L.stripH);
    fill(COL.ink, 0.08);
    ctx.fillRect(0, stripTop + L.stripH - 1, L.W, 1);
    const live = net.status === "playing" && net.opponent;
    const bad = net.status === "error" || net.status === "reconnecting";
    fill(bad ? COL.ox : live ? COL.green : COL.inkSoft);
    ctx.beginPath();
    ctx.arc(pad + 4, sy, 3.5, 0, Math.PI * 2);
    ctx.fill();
    const txt = L.compact ? onlineStripShort() : onlineStrip();
    const maxW = L.W - pad * 2 - 18;
    const f = fitPx(txt, L.compact ? 12 : 13, maxW, 600, SANS);
    textAt(txt, f, pad + 16, sy, COL.ink, 600, "left", SANS);
  }
}

function drawBoard() {
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      const [px, py] = sqPos(x, y);
      fill(isLight(x, y) ? COL.light : COL.dark);
      ctx.fillRect(px, py, L.sq, L.sq);
    }
  }

  if (hover && !promo && !(drag && drag.active) && (!net.active || netCanMove())) {
    const [px, py] = sqPos(hover[0], hover[1]);
    ctx.strokeStyle = rgb(COL.ink, 0.3);
    ctx.lineWidth = 1.5;
    ctx.strokeRect(px + 1, py + 1, L.sq - 2, L.sq - 2);
  }

  if (game.lastMove) {
    fill(COL.last);
    for (const p of [game.lastMove.from, game.lastMove.to]) {
      const [px, py] = sqPos(p[0], p[1]);
      ctx.fillRect(px, py, L.sq, L.sq);
    }
  }

  if (game.status === "check" || game.status === "checkmate") {
    const k = Chess.findKing(game, game.turn);
    if (k) {
      fill(COL.check);
      const [px, py] = sqPos(k[0], k[1]);
      ctx.fillRect(px, py, L.sq, L.sq);
    }
  }

  if (sel) {
    fill(COL.sel);
    const [px, py] = sqPos(sel.x, sel.y);
    ctx.fillRect(px, py, L.sq, L.sq);
  }

  // square the dragged piece would land on
  if (drag && drag.active && sel) {
    const ds = toSquare(drag.x, drag.y);
    if (ds && selMoves.some((m) => m.to[0] === ds[0] && m.to[1] === ds[1])) {
      const [px, py] = sqPos(ds[0], ds[1]);
      fill([COL.sel[0], COL.sel[1], COL.sel[2], 0.85]);
      ctx.fillRect(px, py, L.sq, L.sq);
    }
  }

  // Edge coordinates sit on the board and under the pieces, so they only show
  // through where a square is empty instead of printing over a rook's base.
  const fs = Math.max(10, Math.round(L.sq * 0.15));
  const cOnLight = [COL.ink[0], COL.ink[1], COL.ink[2], 0.7];
  const cOnDark = [COL.paperTop[0], COL.paperTop[1], COL.paperTop[2], 0.86];
  for (let x = 1; x <= 8; x++) {
    const [px, py] = sqPos(x, 8);
    textAt(Chess.FILES[x - 1], fs, px + 5, py + L.sq - fs * 0.72, isLight(x, 8) ? cOnLight : cOnDark, 600, "left", SANS);
  }
  for (let y = 1; y <= 8; y++) {
    const [px, py] = sqPos(1, y);
    textAt(String(9 - y), fs, px + 5, py + fs * 0.85, isLight(1, y) ? cOnLight : cOnDark, 600, "left", SANS);
  }

  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      const p = game.board[y][x];
      if (p && !(drag && drag.active && x === drag.from[0] && y === drag.from[1])) {
        const [px, py] = sqPos(x, y);
        drawPiece(ctx, p.t, p.c, px, py, L.sq);
      }
    }
  }

  if (lockActive()) {
    const [px, py] = sqPos(game.lock.x, game.lock.y);
    fill(COL.ox);
    ctx.lineWidth = Math.max(2, L.sq * 0.065);
    ctx.strokeStyle = ctx.fillStyle;
    ctx.strokeRect(px + 2.5, py + 2.5, L.sq - 5, L.sq - 5);
  }

  for (const m of selMoves) {
    const [px, py] = sqPos(m.to[0], m.to[1]);
    const cx = px + L.sq / 2, cy = py + L.sq / 2;
    fill(COL.dot);
    if (m.capture) {
      ctx.lineWidth = Math.max(2, L.sq * 0.065);
      ctx.strokeStyle = ctx.fillStyle;
      ctx.beginPath();
      ctx.arc(cx, cy, L.sq * 0.41, 0, Math.PI * 2);
      ctx.stroke();
    } else {
      ctx.beginPath();
      ctx.arc(cx, cy, L.sq * 0.125, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // the lifted piece rides above the dots
  if (drag && drag.active) {
    const p = game.board[drag.from[1]][drag.from[0]];
    if (p) {
      const s = L.sq * 1.12;
      ctx.save();
      ctx.shadowColor = rgb(COL.ink, 0.4);
      ctx.shadowBlur = L.sq * 0.14;
      ctx.shadowOffsetY = L.sq * 0.1;
      drawPiece(ctx, p.t, p.c, drag.x - s / 2, drag.y - s / 2, s);
      ctx.restore();
    }
  }

  fill(COL.ink, 0.85);
  ctx.lineWidth = 1.5;
  ctx.strokeStyle = ctx.fillStyle;
  ctx.strokeRect(L.x + 0.75, L.y + 0.75, L.size - 1.5, L.size - 1.5);
}

function drawPanel() {
  if (!L.wide) return;
  fill(COL.paper2);
  ctx.fillRect(L.panelX, L.top, L.panelW, L.H - L.top);
  fill(COL.ink, 0.14);
  ctx.fillRect(L.panelX, L.top, 1, L.H - L.top);

  const pad = Math.floor(L.panelW * 0.08);
  const x = L.panelX + pad;
  const inner = L.panelW - pad * 2;
  let y = L.top + pad;

  if (net.active) {
    textAt("Online game", 13, x, y + 12, COL.inkSoft, 600, "left", SANS);
    y += 22;
    const cf = Math.round(L.fontB * 0.86);
    textAt(net.code.split("").join(" "), cf, x - 2, y + cf, COL.ink, 700, "left", MONO);
    y += cf + 10;
    const side = net.color === "w" ? "White" : net.color === "b" ? "Black" : "…";
    const line = "You are " + side + " · " + onlineStateLabel();
    const lf = fitPx(line, 14, inner, 500, SANS);
    textAt(line, lf, x, y + 14, COL.ink, 500, "left", SANS);
    y += 28;
    fill(COL.ink, 0.12);
    ctx.fillRect(x, y, inner, 1);
    y += 18;
  }

  textAt("Moves", 13, x, y + 12, COL.inkSoft, 600, "left", SANS);
  y += 22;
  fill(COL.ink, 0.12);
  ctx.fillRect(x, y, inner, 1);
  y += 8;

  const lh = Math.max(26, L.fontS * 1.8);
  const colW = inner / 2;
  const hist = game.history;
  const lastRow = Math.ceil(hist.length / 2);
  const hintH = 40;
  const maxRows = Math.max(1, Math.floor((L.H - y - pad - hintH) / lh));
  const firstRow = Math.max(0, lastRow - maxRows);

  for (let row = firstRow; row < lastRow; row++) {
    const wy = y + (row - firstRow) * lh + lh / 2;
    textAt(String(row + 1) + ".", L.fontS * 0.9, x, wy, COL.inkSoft, 400, "left", MONO);
    const wMove = hist[row * 2];
    const bMove = hist[row * 2 + 1];
    if (wMove) textAt(wMove.san, L.fontS, x + colW * 0.36, wy, COL.ink, 600, "left", MONO);
    if (bMove) textAt(bMove.san, L.fontS, x + colW * 1.1, wy, COL.ink, 600, "left", MONO);
  }

  if (hist.length === 0) {
    textAt("No moves yet.", 14, x, y + lh / 2, COL.inkSoft, 400, "left", SANS);
  }

  const hintY = L.H - pad - 12;
  fill(COL.ink, 0.1);
  ctx.fillRect(x, hintY - 24, inner, 1);
  const hint = net.active ? "N new game · C cash out · click the title to go home" : "N new game · U undo · C cash out";
  const hf = fitPx(hint, 12.5, inner, 400, SANS);
  textAt(hint, hf, x, hintY, COL.inkSoft, 400, "left", SANS);
}

function drawInventory() {
  const I = L.tray;
  // Online, each player only sees the tray they hold; the opponent's captures
  // are theirs to keep track of. Local play shares one screen, so both show.
  const rows = net.active
    ? (net.color ? [[net.color, null]] : [])
    : [["b", "Black"], ["w", "White"]];
  for (let r = 0; r < rows.length; r++) {
    const [side, label] = rows[r];
    const y = I.y + r * (I.rowH + I.vgap);
    if (label) {
      const lf = fitPx(label, Math.max(12, Math.round(I.rowH * 0.5)), I.labW - 4, 600, SANS);
      textAt(label, lf, I.x, y + I.rowH / 2 + 0.5, COL.ink, 600, "left", SANS);
    }

    for (let i = 0; i < 5; i++) {
      const cx = I.x + I.labW + i * I.step;
      const item = inv[side][i];
      const rad = Math.min(7, I.rowH * 0.28);
      if (!item) {
        ctx.strokeStyle = rgb([COL.ink[0], COL.ink[1], COL.ink[2], 0.13]);
        ctx.lineWidth = 1;
        roundRect(cx + 0.5, y + 0.5, I.cellW - 1, I.rowH - 1, rad);
        ctx.stroke();
        continue;
      }

      fill(COL.paperTop);
      roundRect(cx, y, I.cellW, I.rowH, rad);
      ctx.fill();
      if (item.age < 0.9) {
        const k = 1 - item.age / 0.9;
        fill([COL.sel[0], COL.sel[1], COL.sel[2], 0.85 * k]);
        roundRect(cx, y, I.cellW, I.rowH, rad);
        ctx.fill();
      }
      ctx.strokeStyle = rgb([COL.ink[0], COL.ink[1], COL.ink[2], 0.45]);
      ctx.lineWidth = 1;
      roundRect(cx + 0.5, y + 0.5, I.cellW - 1, I.rowH - 1, rad);
      ctx.stroke();
      fill(COL.ox);
      roundRect(cx + 4, y + I.rowH * 0.24, 3, I.rowH * 0.52, 1.5);
      ctx.fill();

      const f = fitPx(item.name, Math.max(11, Math.round(I.rowH * 0.5)), I.cellW - 16, 600, SANS);
      textAt(item.name, f, cx + I.cellW / 2 + 3, y + I.rowH / 2 + 0.5, COL.ink, 600, "center", SANS);
    }
  }
}

function drawResultCard(title, sub) {
  // Soft paper veil over the board, then a plain centred result.
  ctx.fillStyle = rgb(COL.paper, 0.9);
  ctx.fillRect(L.x, L.y, L.size, L.size);

  const cx = L.x + L.size / 2;
  const cy = L.y + L.size / 2;
  const maxW = L.size * 0.84;

  const tPx = fitPx(title, Math.floor(L.size * 0.145), maxW, 700);
  const sPx = fitPx(sub, Math.floor(L.size * 0.048), maxW, 500, SANS);
  const ruleW = Math.floor(L.size * 0.08);

  const tY = cy - tPx * 0.3;
  const sY = cy + sPx * 2.4;

  textAt(title, tPx, cx, tY, COL.ink, 700, "center", SERIF);
  fill(COL.green);
  ctx.fillRect(cx - ruleW / 2, cy + sPx * 0.9, ruleW, 2);
  textAt(sub, sPx, cx, sY, COL.inkSoft, 500, "center", SANS);
}

function drawResult() {
  if (net.active && net.status === "error") {
    drawResultCard("Online game", net.error || "Connection lost.");
    return;
  }
  const info = resultInfo();
  if (!info) return;
  drawResultCard(info[0], info[1]);
}

function drawToast() {
  if (!toast) return;
  const k = toast.t / toast.life;
  let a = 1;
  if (k < 0.08) a = k / 0.08;
  else if (k > 0.82) a = Math.max(0, (1 - k) / 0.18);

  const basePx = L.compact ? 14 : 16;
  const f = fitPx(toast.text, basePx, L.size * 0.72, 600, SANS);
  const tw = textW(toast.text, f, 600, SANS);
  const padX = Math.round(f * 1.05), padY = Math.round(f * 0.68);
  const bw = tw + padX * 2, bh = f + padY * 2;
  const bx = Math.floor(L.x + (L.size - bw) / 2);
  const by = Math.floor(L.y + L.size - bh - Math.max(12, L.sq * 0.28));

  ctx.save();
  ctx.globalAlpha = a;
  ctx.fillStyle = rgb(COL.ink, 0.92);
  roundRect(bx, by, bw, bh, bh / 2);
  ctx.fill();
  textAt(toast.text, f, bx + bw / 2, by + bh / 2 + 0.5, COL.paperTop, 600, "center", SANS);
  ctx.restore();
}

function pie(cx, cy, r, a0, a1) {
  ctx.beginPath();
  ctx.moveTo(cx, cy);
  ctx.arc(cx, cy, r, a0, a1);
  ctx.closePath();
  ctx.fill();
}

function drawPromoWheel() {
  if (!promo) return;
  const cx = L.x + L.size / 2;
  const cy = L.y + L.size / 2;
  const R = Math.min(L.size * 0.33, L.H * 0.26);
  const settled = promo.phase === "done";

  ctx.fillStyle = rgb(COL.paper, 0.88);
  ctx.fillRect(0, 0, L.W, L.H);

  // ink backing disc
  fill(COL.ink);
  ctx.beginPath();
  ctx.arc(cx, cy, R * 1.16, 0, Math.PI * 2);
  ctx.fill();

  for (let i = 0; i < WHEEL.length; i++) {
    const e = WHEEL[i];
    const sec = SECTORS[i];
    const c = PIECE_COL[e.t] || COL.dark;
    const hot = settled && i === promo.idx;
    const s = hot ? 1 : settled ? 0.62 : 0.82;
    fill([c[0] * s, c[1] * s, c[2] * s, 1]);
    const [a0, a1] = sectorArc(sec, promo.rot);
    pie(cx, cy, R, a0, a1);
  }

  // thin ink dividers
  ctx.strokeStyle = rgb(COL.ink);
  ctx.lineWidth = 1.5;
  for (let i = 0; i < WHEEL.length; i++) {
    const a0 = SECTORS[i].a0 + promo.rot;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + Math.cos(a0) * R, cy + Math.sin(a0) * R);
    ctx.stroke();
  }
  ctx.beginPath();
  ctx.arc(cx, cy, R, 0, Math.PI * 2);
  ctx.stroke();

  for (let i = 0; i < WHEEL.length; i++) {
    const e = WHEEL[i];
    const sec = SECTORS[i];
    const ang = sec.mid + promo.rot;
    const hot = settled && i === promo.idx;
    const gd = R * 0.66;
    const gs = R * (hot ? 0.42 : 0.33);
    const gx = cx + Math.cos(ang) * gd;
    const gy = cy + Math.sin(ang) * gd;
    drawPiece(ctx, e.t, promo.move.color, gx - gs / 2, gy - gs / 2, gs);

    const pct = Math.floor((e.w / WHEEL_TOTAL) * 100 + 0.5) + "%";
    const fpx = Math.max(10, Math.floor(R * 0.15));
    const px = cx + Math.cos(ang) * R * 0.34;
    const py = cy + Math.sin(ang) * R * 0.34;
    textAt(pct, fpx, px, py, hot ? COL.ink : [COL.ink[0], COL.ink[1], COL.ink[2], 0.68], 600, "center", SANS);
  }

  // hub: paper disc with ink rule
  fill(COL.paperTop);
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.22, 0, Math.PI * 2);
  ctx.fill();
  fill(COL.ink);
  ctx.lineWidth = 2;
  ctx.strokeStyle = ctx.fillStyle;
  ctx.beginPath();
  ctx.arc(cx, cy, R * 0.22, 0, Math.PI * 2);
  ctx.stroke();

  // centre dot
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(2, R * 0.035), 0, Math.PI * 2);
  ctx.fill();

  if (settled) {
    const sec = SECTORS[promo.idx];
    const [a0, a1] = sectorArc(sec, promo.rot);
    const pulse = 0.65 + 0.35 * Math.sin(promo.settled * 18);
    ctx.strokeStyle = rgb(COL.ink, pulse);
    ctx.lineWidth = Math.max(3, R * 0.07);
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, R - 2, a0, a1);
    ctx.closePath();
    ctx.stroke();
  }

  // ink pointer dropping from above
  const tipY = cy - R * 0.9;
  fill(COL.ox);
  ctx.beginPath();
  ctx.moveTo(cx, tipY);
  ctx.lineTo(cx - R * 0.14, tipY - R * 0.33);
  ctx.lineTo(cx + R * 0.14, tipY - R * 0.33);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = rgb(COL.ink);
  ctx.lineWidth = 1.5;
  ctx.stroke();

  // caption pill under the wheel
  const text = settled
    ? (PIECE_NAMES[promo.result] || promo.result) + " · " +
      Math.floor(promo.prob * 100 + 0.5) + "%"
    : "Spinning…";
  const f = fitPx(text, Math.max(13, Math.floor(R * 0.24)), L.size * 0.6, 600, SANS);
  const tw = textW(text, f, 600, SANS);
  const padX = Math.floor(f * 1.1), padY = Math.floor(f * 0.7);
  const bw = tw + padX * 2, bh = f + padY * 2;
  const bx = Math.floor(cx - bw / 2);
  let by = Math.floor(cy + R * 1.32 - bh / 2);
  by = Math.min(by, L.H - bh - 8);
  by = Math.max(by, 8);

  fill(settled ? COL.ox : COL.ink, 0.96);
  roundRect(bx, by, bw, bh, bh / 2);
  ctx.fill();
  textAt(text, f, bx + bw / 2, by + bh / 2 + 0.5, COL.paperTop, 600, "center", SANS);
}

// ---------- effects ----------

function spawnCapture(x, y) {
  const cx = L.x + (x - 0.5) * L.sq, cy = L.y + (y - 0.5) * L.sq;
  // One ink ring marks the square; no debris.
  fx.push({ kind: "ring", x: cx, y: cy, t: 0, life: 0.36, s: L.sq });
}

function updateFX(dt) {
  for (let i = fx.length - 1; i >= 0; i--) {
    const e = fx[i];
    e.t += dt;
    if (e.t >= e.life) fx.splice(i, 1);
  }
}

function drawFX() {
  for (const e of fx) {
    const k = e.t / e.life;
    fill([COL.ink[0], COL.ink[1], COL.ink[2], 0.7 * (1 - k)]);
    ctx.lineWidth = Math.max(1, e.s * 0.06 * (1 - k));
    ctx.strokeStyle = ctx.fillStyle;
    ctx.beginPath();
    ctx.arc(e.x, e.y, e.s * (0.16 + 0.5 * k), 0, Math.PI * 2);
    ctx.stroke();
  }
}

function say(text) {
  toast = { text, t: 0, life: Math.max(2.2, text.length * 0.048) };
}

function clearFX() {
  fx = [];
  toast = null;
}

// ---------- moves ----------

function clearSel() {
  sel = null;
  selMoves = [];
}

function doMove(move) {
  let cap = game.board[move.to[1]][move.to[0]];
  let capX = move.to[0], capY = move.to[1];
  if (!cap && move.ep) {
    cap = game.board[move.from[1]][move.to[0]];
    capX = move.to[0];
    capY = move.from[1];
  }
  const invBefore = snapshotInv();
  const res = Chess.makeMove(game, move);
  game = res.game;
  const entry = game.history[game.history.length - 1];
  if (entry) entry.invBefore = invBefore;

  // Captures pocket an ability item in the mover's inventory. Nothing fires.
  if (cap) {
    spawnCapture(capX, capY);
    addLoot(move.color);
  }

  const lock = game.lock;
  if (lock && lock.side === move.color) {
    if (move.from[0] === lock.x && move.from[1] === lock.y) {
      lock.x = move.to[0];
      lock.y = move.to[1];
    }
    lock.turns -= 1;
    if (lock.turns <= 0) game.lock = null;
  }

  fixLock();
  clearSel();

  if (net.active) {
    sendNet({ type: "move", move: { from: move.from, to: move.to, promo: move.promo || null } });
  }
}

function startPromotion(m) {
  promo = buildSpin(m, lastPromoRot);
}

function finishPromotion() {
  const p = promo;
  if (!p) return;
  promo = null;
  lastPromoRot = p.rot;
  const m = {
    from: p.move.from, to: p.move.to, piece: p.move.piece, color: p.move.color,
    capture: p.move.capture, promo: p.result,
  };
  const prevToast = toast;
  doMove(m);
  const label = "Wheel said " + (PIECE_NAMES[p.result] || p.result) +
    " (" + Math.floor(p.prob * 100 + 0.5) + "%).";
  if (toast && toast !== prevToast) {
    toast.text = toast.text + " " + label;
    toast.t = 0;
  } else {
    say(label);
  }
}

function advancePromotion() {
  if (!promo) return;
  if (promo.phase === "spin") {
    promo.rot = promo.endRot;
    promo.t = promo.dur;
    promo.phase = "done";
    promo.settled = 0;
  } else {
    finishPromotion();
  }
}

function updatePromotion(dt) {
  if (!promo) return;
  if (promo.phase === "spin") {
    promo.t += dt;
    const k = Math.min(1, promo.t / promo.dur);
    const e = 1 - Math.pow(1 - k, 3);
    promo.rot = promo.startRot + (promo.endRot - promo.startRot) * e;
    if (k >= 1) {
      promo.phase = "done";
      promo.settled = 0;
    }
  } else {
    promo.settled += dt;
    if (promo.settled >= 0.8) finishPromotion();
  }
}

function cashOut() {
  if (Chess.isOver(game)) return;
  if (!sel) { say("Pick a piece to cash out."); return; }
  if (net.active && !netCanMove()) return;
  const res = Chess.cashOut(game, sel.x, sel.y);
  if (!res.ok) { if (res.error) say(res.error); return; }

  const cx = sel.x, cy = sel.y;
  game = res.game;
  clearSel();
  clearFX();
  fixLock();
  spawnCapture(cx, cy);
  say(res.message);
  if (net.active) sendNet({ type: "cash", from: [cx, cy] });
}

// ---------- input ----------

function toSquare(mx, my) {
  const x = Math.floor((mx - L.x) / L.sq) + 1;
  const y = Math.floor((my - L.y) / L.sq) + 1;
  if (x >= 1 && x <= 8 && y >= 1 && y <= 8) return [x, y];
  return null;
}

function tryMoveTo(x, y) {
  if (!sel) return false;
  if (net.active && !netCanMove()) return false;
  const matches = selMoves.filter((m) => m.to[0] === x && m.to[1] === y);
  if (matches.length === 0) return false;
  const m = matches[0];
  if (m.promo && matches.length > 1) startPromotion(m);
  else doMove(m);
  return true;
}

function newGame() {
  if (net.active) {
    if (net.status === "error") { leaveNet(); return; }
    sendNet({ type: "new" });
    return;
  }
  game = Chess.newGame();
  inv = emptyInv();
  promo = null;
  lastPromoRot = null;
  clearSel();
  clearFX();
}

function mate1() {
  if (net.active) { say("Mate 1 is a local puzzle."); return; }
  const g = Chess.newGame();
  for (let y = 1; y <= 8; y++) for (let x = 1; x <= 8; x++) g.board[y][x] = null;
  g.board[1][7] = { t: "k", c: "b" };
  g.board[2][6] = { t: "p", c: "b" };
  g.board[2][7] = { t: "p", c: "b" };
  g.board[2][8] = { t: "p", c: "b" };
  g.board[8][1] = { t: "r", c: "w" };
  g.board[8][2] = { t: "k", c: "w" };
  g.turn = "w";
  g.castling = { wk: false, wq: false, bk: false, bq: false };
  g.history = [];
  g.status = "playing";
  g.winner = null;
  g.lastMove = null;
  game = g;
  inv = emptyInv();
  promo = null;
  clearSel();
  clearFX();
  say("Testing board — mate in 1.");
}

function undo() {
  if (net.active) { say("No undo in an online game."); return; }
  if (game.history.length > 0) {
    const entry = game.history[game.history.length - 1];
    game = entry.state;
    inv = entry.invBefore ? entry.invBefore : emptyInv();
    promo = null;
    clearSel();
    clearFX();
  }
}

function onPointerDown(e) {
  if (e.button !== 0) return;
  const r = canvas.getBoundingClientRect();
  const mx = e.clientX - r.left;
  const my = e.clientY - r.top;

  if (promo) { advancePromotion(); return; }
  if (L.homeR && inside(L.homeR, mx, my)) { leaveNet(); return; }
  if (inside(L.newR, mx, my)) { newGame(); return; }
  if (inside(L.mateR, mx, my)) { mate1(); return; }
  if (inside(L.cashR, mx, my)) { cashOut(); return; }
  const sq = toSquare(mx, my);
  if (!sq) return;
  const [x, y] = sq;
  pointer.x = mx; pointer.y = my;

  if (tryMoveTo(x, y)) return;

  const p = game.board[y][x];
  if (p && p.c === game.turn && !Chess.isOver(game) && (!net.active || netCanMove())) {
    fixLock();
    if (lockActive() && !(x === game.lock.x && y === game.lock.y)) {
      clearSel();
      return;
    }
    const wasSel = !!(sel && sel.x === x && sel.y === y);
    if (!wasSel) {
      sel = { x, y };
      selMoves = Chess.legalMoves(game, x, y);
    }
    drag = { from: [x, y], sx: mx, sy: my, x: mx, y: my, active: false, wasSel, pointerId: e.pointerId };
    try { canvas.setPointerCapture(e.pointerId); } catch {}
  } else {
    clearSel();
  }
}

function refreshHover(mx, my) {
  pointer.x = mx; pointer.y = my;
  const overButton = L && (!!L.homeR && inside(L.homeR, mx, my) || inside(L.newR, mx, my) ||
    inside(L.mateR, mx, my) || inside(L.cashR, mx, my));
  const sq = L && !promo ? toSquare(mx, my) : null;
  hover = sq;
  const live = !net.active || netCanMove();
  canvas.style.cursor = drag && drag.active ? "grabbing" : (overButton || (sq && live) ? "pointer" : "default");
}

function onPointerMove(e) {
  const r = canvas.getBoundingClientRect();
  const mx = e.clientX - r.left;
  const my = e.clientY - r.top;
  if (drag) {
    drag.x = mx;
    drag.y = my;
    if (!drag.active && Math.hypot(mx - drag.sx, my - drag.sy) > 4) drag.active = true;
  }
  refreshHover(mx, my);
}

function onPointerUp(e) {
  if (e.button !== 0 || !drag) return;
  const d = drag;
  if (e.pointerId !== d.pointerId) return;
  drag = null;
  try { canvas.releasePointerCapture(d.pointerId); } catch {}
  const r = canvas.getBoundingClientRect();
  const mx = e.clientX - r.left;
  const my = e.clientY - r.top;

  if (d.active) {
    const sq = toSquare(mx, my);
    if (!(sq && tryMoveTo(sq[0], sq[1]))) clearSel();
  } else if (d.wasSel) {
    clearSel();
  }
  refreshHover(mx, my);
}

function onPointerCancel(e) {
  if (!drag || (e.pointerId !== undefined && e.pointerId !== drag.pointerId)) return;
  try { canvas.releasePointerCapture(drag.pointerId); } catch {}
  drag = null;
  refreshHover(pointer.x, pointer.y);
}

function onKeyDown(e) {
  if (e.repeat) return;
  const k = e.key.toLowerCase();
  if (promo) {
    if (k === "escape" || k === " " || k === "enter") {
      e.preventDefault();
      advancePromotion();
    }
    return;
  }
  if (k === "escape") { drag = null; clearSel(); }
  else if (k === "n") newGame();
  else if (k === "u") undo();
  else if (k === "c") cashOut();
}

// ---------- loop ----------

function resize() {
  const rect = canvas.getBoundingClientRect();
  view.dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  view.w = Math.max(1, Math.round(rect.width));
  view.h = Math.max(1, Math.round(rect.height));
  canvas.width = Math.round(view.w * view.dpr);
  canvas.height = Math.round(view.h * view.dpr);
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  L = layout();
  clearSel();
  clearFX();
}

let lastT = 0;

function frame(now) {
  const dt = Math.min(0.05, Math.max(0, (now - lastT) / 1000));
  lastT = now;

  updateFX(dt);
  updatePromotion(dt);
  for (const side of ["w", "b"]) {
    for (const it of inv[side]) if (it) it.age += dt;
  }
  if (toast) {
    toast.t += dt;
    if (toast.t >= toast.life) toast = null;
  }

  fill(COL.paper);
  ctx.fillRect(0, 0, L.W, L.H);
  drawBoard();
  drawFX();
  drawToast();
  drawTopBar();
  drawPanel();
  drawInventory();
  drawResult();
  drawPromoWheel();

  requestAnimationFrame(frame);
}

canvas.addEventListener("pointerdown", onPointerDown);
canvas.addEventListener("pointermove", onPointerMove);
canvas.addEventListener("pointerup", onPointerUp);
canvas.addEventListener("pointercancel", onPointerCancel);
canvas.addEventListener("pointerleave", () => {
  if (drag && drag.active) return;
  pointer.x = -1;
  pointer.y = -1;
  hover = null;
  canvas.style.cursor = "default";
});
canvas.addEventListener("contextmenu", (e) => e.preventDefault());
window.addEventListener("keydown", onKeyDown);
window.addEventListener("resize", resize);

// Coming back to the tab should feel instant rather than waiting for the next tick.
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !net.active || net.stopped || net.status === "error") return;
  if (net.status === "playing" || net.status === "waiting" || net.status === "reconnecting") pollNet();
});

// Phones change the visible height as their address bars slide in and out;
// follow the visual viewport so the board never sits under the toolbar.
if (window.visualViewport) window.visualViewport.addEventListener("resize", resize);
window.addEventListener("orientationchange", () => setTimeout(resize, 120));

const params = new URLSearchParams(window.location.search);
const roomCode = String(params.get("code") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
const roomSeat = params.get("as") === "w" || params.get("as") === "b" ? params.get("as") : null;

// Online mode and the Mate 1 board must be set before the first layout so the
// board leaves room for the online strip (net.active is read by layout()).
if (roomCode.length === 4) startOnline(roomCode, roomSeat);
else if (params.get("mate") === "1") mate1();

resize();
loadPieces().then(() => requestAnimationFrame((t) => { lastT = t; frame(t); }));
