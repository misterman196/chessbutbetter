// Online rooms. A room is one game between two seats: "w" (whoever created it)
// and "b" (whoever joined with the four-letter code). All rules run here on
// the server with the same chess.js the browser uses, so a client can only
// ever send an intent — the server decides whether it is legal.
import * as Chess from "./chess.js";
import { WHEEL, WHEEL_TOTAL } from "./promo.js";

// No I or O — too easy to misread in a code someone reads aloud.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LEN = 4;
const ROOM_TTL = 15 * 60 * 1000; // empty rooms stick around this long for reconnects
const MAX_ROOMS = 400;
const SEATS = ["w", "b"];

const cleanCode = (raw) => String(raw || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8);

function snapshot(g) {
  const board = [new Array(9).fill(null)];
  for (let y = 1; y <= 8; y++) {
    const row = [null];
    for (let x = 1; x <= 8; x++) {
      const p = g.board[y][x];
      row.push(p ? { t: p.t, c: p.c } : null);
    }
    board.push(row);
  }
  return {
    board,
    turn: g.turn,
    castling: { ...g.castling },
    ep: g.ep ? [g.ep[0], g.ep[1]] : null,
    halfmove: g.halfmove,
    fullmove: g.fullmove,
    status: g.status,
    winner: g.winner,
    lastMove: g.lastMove ? { ...g.lastMove } : null,
    lock: g.lock ? { ...g.lock } : null,
    history: g.history.map((h) => ({ san: h.san })),
  };
}

const inRange = (n) => Number.isInteger(n) && n >= 1 && n <= 8;

export function createRoomManager() {
  const rooms = new Map();
  const conns = new Set();

  function send(conn, obj) {
    if (conn) conn.send(JSON.stringify(obj));
  }

  function broadcast(room, obj) {
    for (const c of SEATS) send(room.players[c], obj);
  }

  function newCode() {
    for (let i = 0; i < 50; i++) {
      let code = "";
      for (let k = 0; k < CODE_LEN; k++) {
        code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
      }
      if (!rooms.has(code)) return code;
    }
    return null;
  }

  function detachWatcher(conn) {
    const room = conn.watching;
    conn.watching = null;
    if (room && room.watcher === conn) {
      room.watcher = null;
      if (!room.players.w && !room.players.b) room.emptySince = Date.now();
    }
  }

  function leave(conn) {
    detachWatcher(conn);
    const room = conn.room;
    conn.room = null;
    if (!room) return;
    const seat = conn.seat;
    conn.seat = null;
    if (room.players[seat] === conn) room.players[seat] = null;
    const other = room.players[seat === "w" ? "b" : "w"];
    if (other) send(other, { type: "opponent", present: false });
    if (!room.players.w && !room.players.b) room.emptySince = Date.now();
  }

  // Lobby "create": makes the room and watches it, but holds no seat. The
  // creator's board page claims White with join { as: "w" } once someone shows up.
  function create(conn) {
    if (conn.room) leave(conn);
    detachWatcher(conn);
    prune();
    if (rooms.size >= MAX_ROOMS) {
      send(conn, {
        type: "error",
        reason: "busy",
        message: "The server is full of games right now. Try again in a minute.",
      });
      return;
    }
    const code = newCode();
    if (!code) {
      send(conn, { type: "error", reason: "busy", message: "Could not make a new code. Try again." });
      return;
    }
    const room = {
      code,
      game: Chess.newGame(),
      players: { w: null, b: null },
      watcher: conn,
      emptySince: null,
      touched: Date.now(),
    };
    rooms.set(code, room);
    conn.watching = room;
    send(conn, { type: "created", code });
  }

  // Lobby "join": only checks the code is real, so the board page can claim the seat.
  function check(conn, rawCode) {
    const code = cleanCode(rawCode);
    const room = rooms.get(code);
    if (!room) {
      send(conn, {
        type: "error",
        reason: "not_found",
        message: "No game with the code " + (code || "????") + ".",
      });
      return;
    }
    if (room.players.w && room.players.b) {
      send(conn, { type: "error", reason: "full", message: "That game already has two players." });
      return;
    }
    send(conn, { type: "found", code: room.code });
  }

  function join(conn, rawCode, as) {
    const code = cleanCode(rawCode);
    const room = rooms.get(code);
    if (!room) {
      send(conn, {
        type: "error",
        reason: "not_found",
        message: "No game with the code " + (code || "????") + ".",
      });
      return;
    }

    let seat = null;
    if (as === "w" || as === "b") {
      // The board page asks for its own seat, including when reclaiming it.
      if (room.players[as]) {
        send(conn, { type: "error", reason: "seat_taken", message: "That seat is already taken." });
        return;
      }
      seat = as;
    } else if (!room.players.b) {
      seat = "b";
    } else if (!room.players.w) {
      seat = "w";
    } else {
      send(conn, { type: "error", reason: "full", message: "That game already has two players." });
      return;
    }

    if (conn.room) leave(conn);
    detachWatcher(conn);
    room.players[seat] = conn;
    room.emptySince = null;
    conn.room = room;
    conn.seat = seat;

    const other = room.players[seat === "w" ? "b" : "w"];
    send(conn, { type: "joined", code, color: seat, opponent: !!other, state: snapshot(room.game) });
    if (other) send(other, { type: "opponent", present: true });
    // A friend has arrived at a room whose creator is still in the lobby.
    if (seat === "b" && room.watcher && room.watcher !== conn) {
      send(room.watcher, { type: "opponent", present: true });
    }
  }

  function doMove(room, conn, seat, mv) {
    const g = room.game;
    const resync = () => send(conn, { type: "state", state: snapshot(g) });
    if (Chess.isOver(g) || g.turn !== seat) return resync();
    if (!mv || !Array.isArray(mv.from) || !Array.isArray(mv.to)) return resync();
    const [fx, fy] = mv.from;
    const [tx, ty] = mv.to;
    if (!inRange(fx) || !inRange(fy) || !inRange(tx) || !inRange(ty)) return resync();

    const matches = Chess.legalMoves(g, fx, fy).filter((m) => m.to[0] === tx && m.to[1] === ty);
    if (matches.length === 0) return resync();

    let move;
    if (matches.length > 1 || matches[0].promo) {
      // Promotion: the client tells us what the wheel landed on; we check the
      // wheel's own odds rather than trusting a claimed probability.
      move = matches.find((m) => m.promo === mv.promo);
      if (!move) return resync();
    } else {
      move = matches[0];
    }

    const capture = move.capture
      ? (move.ep ? [move.to[0], move.from[1]] : [move.to[0], move.to[1]])
      : null;
    const out = Chess.makeMove(g, move);
    room.game = out.game;

    const info = { by: seat, from: move.from.slice(), to: move.to.slice(), san: out.san, capture };
    if (move.promo) {
      const entry = WHEEL.find((e) => e.t === move.promo);
      info.wheel = { t: move.promo, prob: entry ? entry.w / WHEEL_TOTAL : 0 };
    }
    broadcast(room, { type: "state", state: snapshot(room.game), move: info });
  }

  function doCash(room, conn, seat, from) {
    const g = room.game;
    const resync = () => send(conn, { type: "state", state: snapshot(g) });
    if (Chess.isOver(g) || g.turn !== seat) return resync();
    if (!Array.isArray(from) || !inRange(from[0]) || !inRange(from[1])) return resync();
    const res = Chess.cashOut(g, from[0], from[1]);
    if (!res.ok) return resync();
    room.game = res.game;
    broadcast(room, {
      type: "state",
      state: snapshot(room.game),
      cash: {
        by: seat,
        from: [from[0], from[1]],
        piece: res.piece,
        place: res.place,
        message: res.message,
      },
    });
  }

  function onMessage(conn, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      return;
    }
    if (!msg || typeof msg.type !== "string") return;

    if (msg.type === "create") {
      create(conn);
      return;
    }

    if (msg.type === "check") {
      check(conn, msg.code);
      return;
    }

    if (msg.type === "join") {
      join(conn, msg.code, msg.as);
      return;
    }

    const room = conn.room;
    if (!room) {
      send(conn, { type: "error", reason: "no_room", message: "Join a game first." });
      return;
    }
    room.touched = Date.now();

    if (msg.type === "move") doMove(room, conn, conn.seat, msg.move);
    else if (msg.type === "cash") doCash(room, conn, conn.seat, msg.from);
    else if (msg.type === "new") {
      room.game = Chess.newGame();
      broadcast(room, { type: "state", state: snapshot(room.game), reset: true });
    }
  }

  function prune() {
    const now = Date.now();
    for (const [code, room] of rooms) {
      const idle = !room.players.w && !room.players.b && !room.watcher;
      if (idle && room.emptySince && now - room.emptySince > ROOM_TTL) {
        rooms.delete(code);
      }
    }
  }

  // Ping everyone; drop connections that did not pong since the last sweep.
  function heartbeat() {
    prune();
    for (const conn of conns) {
      if (!conn.alive) {
        conn.finish();
        continue;
      }
      conn.ping();
    }
  }

  function attach(conn) {
    conns.add(conn);
    conn.on("message", (raw) => onMessage(conn, raw));
    conn.on("close", () => {
      conns.delete(conn);
      leave(conn);
    });
  }

  return {
    attach,
    heartbeat,
    stats: () => ({ rooms: rooms.size, conns: conns.size }),
  };
}
