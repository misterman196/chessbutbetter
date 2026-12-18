// Online rooms as plain request/response actions, so the same logic runs
// behind a Vercel Function (Upstash store) and behind `node serve.js` (memory
// store). Clients poll "poll" while waiting; every move is an action.
//
// Keys:  cbb:room:<CODE>        -> room JSON (TTL 24h, refreshed on activity)
//        cbb:pres:<CODE>:w / :b  -> client id of the tab sitting there (TTL 9s)
import * as Chess from "./chess.js";
import { WHEEL, WHEEL_TOTAL } from "./promo.js";

// No I or O — too easy to misread in a code someone reads aloud.
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
const CODE_LEN = 4;
const ROOM_TTL = 24 * 60 * 60 * 1000;
const PRESENCE_MS = 9000;
const SEATS = ["w", "b"];
const cleanCode = (raw) => String(raw || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 8);
const other = (seat) => (seat === "w" ? "b" : "w");
const roomKey = (code) => "cbb:room:" + code;
const presKey = (code, seat) => "cbb:pres:" + code + ":" + seat;
const inRange = (n) => Number.isInteger(n) && n >= 1 && n <= 8;
const err = (reason, message) => ({ type: "error", reason, message });

// Compact state kept in the room: current position, no undo history states.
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
  };
}

function fromSnapshot(st) {
  const board = Array.from({ length: 9 }, () => new Array(9).fill(null));
  for (let y = 1; y <= 8; y++) {
    for (let x = 1; x <= 8; x++) {
      const p = st.board[y] && st.board[y][x];
      board[y][x] = p ? { t: p.t, c: p.c } : null;
    }
  }
  return {
    board,
    turn: st.turn,
    castling: { ...st.castling },
    ep: st.ep ? [st.ep[0], st.ep[1]] : null,
    halfmove: st.halfmove,
    fullmove: st.fullmove,
    history: [],
    status: st.status,
    winner: st.winner,
    lastMove: st.lastMove ? { ...st.lastMove } : null,
    lock: st.lock ? { ...st.lock } : null,
  };
}

// Applies one move to the room in place. Returns the info to broadcast, or
// null when the move is not legal for the player in that seat right now.
function applyMove(room, seat, mv) {
  const g = fromSnapshot(room.game);
  if (Chess.isOver(g) || g.turn !== seat) return null;
  if (!mv || !Array.isArray(mv.from) || !Array.isArray(mv.to)) return null;
  const [fx, fy] = mv.from;
  const [tx, ty] = mv.to;
  if (!inRange(fx) || !inRange(fy) || !inRange(tx) || !inRange(ty)) return null;

  const matches = Chess.legalMoves(g, fx, fy).filter((m) => m.to[0] === tx && m.to[1] === ty);
  if (matches.length === 0) return null;

  let move;
  if (matches.length > 1 || matches[0].promo) {
    // Promotion: the client tells us what the wheel landed on; we check the
    // wheel's own odds rather than trusting a claimed probability.
    move = matches.find((m) => m.promo === mv.promo);
    if (!move) return null;
  } else {
    move = matches[0];
  }

  const capture = move.capture
    ? (move.ep ? [move.to[0], move.from[1]] : [move.to[0], move.to[1]])
    : null;
  const out = Chess.makeMove(g, move);
  room.game = snapshot(out.game);
  room.sans.push(out.san);

  const info = { by: seat, from: move.from.slice(), to: move.to.slice(), san: out.san, capture };
  if (move.promo) {
    const entry = WHEEL.find((e) => e.t === move.promo);
    info.wheel = { t: move.promo, prob: entry ? entry.w / WHEEL_TOTAL : 0 };
  }
  return info;
}

function applyCash(room, seat, from) {
  const g = fromSnapshot(room.game);
  if (Chess.isOver(g) || g.turn !== seat) return null;
  if (!Array.isArray(from) || !inRange(from[0]) || !inRange(from[1])) return null;
  const res = Chess.cashOut(g, from[0], from[1]);
  if (!res.ok) return null;
  room.game = snapshot(res.game);
  room.sans.push(res.san);
  return {
    by: seat,
    from: [from[0], from[1]],
    piece: res.piece,
    place: res.place,
    message: res.message,
  };
}

export function roomService(store) {
  const cleanId = (raw) => String(raw || "").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 40);
  const freshRoom = (code) => ({
    code,
    created: Date.now(),
    updatedAt: Date.now(),
    rev: 0,
    sans: [],
    seats: { w: null, b: null }, // cid of the tab owning each seat
    game: snapshot(Chess.newGame()),
    last: null,
  });

  async function create() {
    for (let i = 0; i < 50; i++) {
      let code = "";
      for (let k = 0; k < CODE_LEN; k++) {
        code += ALPHABET[Math.floor(Math.random() * ALPHABET.length)];
      }
      if (await store.setNX(roomKey(code), JSON.stringify(freshRoom(code)), ROOM_TTL)) {
        return { type: "created", code };
      }
    }
    return err("busy", "Could not make a new code. Try again.");
  }

  // One atomic read-modify-write on the room. fn(room) returns null when the
  // action changes nothing (no write, no rev bump) or an object to broadcast.
  async function mutate(code, fn) {
    for (let i = 0; i < 10; i++) {
      const raw = await store.get(roomKey(code));
      if (!raw) return null;
      const room = JSON.parse(raw);
      const out = fn(room);
      if (!out) return { room, out: null };
      room.rev += 1;
      room.updatedAt = Date.now();
      if (await store.cas(roomKey(code), raw, JSON.stringify(room), ROOM_TTL)) return { room, out };
    }
    return undefined;
  }

  async function watch(rawCode) {
    const code = cleanCode(rawCode);
    const [raw, pb] = await store.getMany([roomKey(code), presKey(code, "b")]);
    if (!raw) return { type: "watch", exists: false };
    // The creator's lobby is never seated, so Black is "here" as soon as the
    // Black seat exists and its owner is still polling — even when the friend
    // joined from another tab in the same browser (same tab id, copied by
    // duplicating the tab or opening it from the same window).
    const b = owners(JSON.parse(raw)).b;
    return { type: "watch", exists: true, opponent: !!b && pb === b };
  }

  function owners(room) {
    const seats = room.seats || {};
    return { w: seats.w || null, b: seats.b || null };
  }

  async function check(rawCode, rawCid) {
    const code = cleanCode(rawCode);
    const cid = cleanId(rawCid);
    const [raw, pw, pb] = await store.getMany([roomKey(code), presKey(code, "w"), presKey(code, "b")]);
    if (!raw) return err("not_found", "No game with the code " + (code || "????") + ".");
    const seats = owners(JSON.parse(raw));
    // A seat is taken while its owner is still around (presence is refreshed
    // every poll); once the owner has been gone for a few seconds the seat
    // opens up again for someone else.
    const taken = (s) => !!seats[s] && seats[s] !== cid && (s === "w" ? pw : pb) === seats[s];
    if (taken("w") && taken("b")) return err("full", "That game already has two players.");
    return { type: "found", code };
  }

  async function join(rawCode, rawCid, want) {
    const code = cleanCode(rawCode);
    const cid = cleanId(rawCid);
    for (let i = 0; i < 10; i++) {
      const raw = await store.get(roomKey(code));
      if (!raw) return err("not_found", "No game with the code " + (code || "????") + ".");
      const room = JSON.parse(raw);
      room.seats = owners(room);
      const [pw, pb] = await store.getMany([presKey(code, "w"), presKey(code, "b")]);
      const pres = { w: pw, b: pb };
      const taken = (s) => !!room.seats[s] && room.seats[s] !== cid && pres[s] === room.seats[s];

      let seat = null;
      if (want === "w" || want === "b") {
        if (taken(want)) return err("seat_taken", "That seat is already taken.");
        seat = want;
      } else if (!taken("b")) seat = "b";
      else if (!taken("w")) seat = "w";
      else return err("full", "That game already has two players.");

      room.seats[seat] = cid;
      if (!(await store.cas(roomKey(code), raw, JSON.stringify(room), ROOM_TTL))) continue;
      await store.set(presKey(code, seat), cid, PRESENCE_MS);
      const oppSeat = other(seat);
      const opp = pres[oppSeat];
      return {
        type: "joined",
        code,
        color: seat,
        // Present means the other seat is owned and its owner is still polling.
        // It does not matter whether that is a different browser or just a
        // second tab of the same one (shared tab id).
        opponent: !!room.seats[oppSeat] && opp === room.seats[oppSeat],
        rev: room.rev,
        state: room.game,
        sans: room.sans,
        last: room.last,
      };
    }
    return err("busy", "The game is busy, try again.");
  }

  // Common path for actions taken from a seat. Only the tab that owns the seat
  // may act on it; presence is refreshed with every request.
  async function seated(msg) {
    const code = cleanCode(msg.code);
    const cid = cleanId(msg.cid);
    const seat = msg.seat === "w" || msg.seat === "b" ? msg.seat : null;
    if (!code || !cid || !seat) return { error: err("no_room", "Join a game first.") };
    const [raw, oppRaw] = await store.getMany([roomKey(code), presKey(code, other(seat))]);
    if (!raw) return { error: err("not_found", "That game has expired. Start a new one.") };
    const room = JSON.parse(raw);
    if (owners(room)[seat] !== cid) {
      return { error: err("seat_lost", "This tab no longer has a seat in that game. Rejoin with the code.") };
    }
    await store.set(presKey(code, seat), cid, PRESENCE_MS);
    const oppSeat = other(seat);
    const oppOwner = owners(room)[oppSeat];
    return {
      code,
      cid,
      seat,
      opponent: !!oppOwner && oppRaw === oppOwner,
    };
  }

  // What changed at the room's latest revision (move / cash / reset), so both
  // the player who acted and the one polling can run the same client cues.
  function eventFields(room) {
    const last = room.last;
    if (!last || last.rev !== room.rev) return {};
    if (last.kind === "cash") return { cash: last.data };
    if (last.kind === "move") return { move: last.data };
    if (last.kind === "new") return { reset: true };
    return {};
  }

  async function poll(msg) {
    const s = await seated(msg);
    if (s.error) return s.error;
    const raw = await store.get(roomKey(s.code));
    if (!raw) return err("not_found", "That game has expired. Start a new one.");
    const room = JSON.parse(raw);
    const base = { type: "sync", rev: room.rev, opponent: s.opponent };
    if (msg.rev === room.rev) return base;
    return { ...base, state: room.game, sans: room.sans, last: room.last, ...eventFields(room) };
  }

  async function act(msg, fn) {
    const s = await seated(msg);
    if (s.error) return s.error;
    const res = await mutate(s.code, (room) => fn(room, s.seat));
    if (res === null) return err("not_found", "That game has expired or the server restarted.");
    if (res === undefined) return err("busy", "The game is busy, try again.");
    if (!res.out) {
      // Refused or stale: just tell this client where things really stand.
      return { type: "sync", rev: res.room.rev, opponent: s.opponent, state: res.room.game, sans: res.room.sans, last: res.room.last, refused: true };
    }
    const room = res.room;
    return { type: "sync", rev: room.rev, opponent: s.opponent, state: room.game, sans: room.sans, last: room.last, ...eventFields(room) };
  }

  async function handle(msg) {
    if (!msg || typeof msg.type !== "string") return err("bad_request", "Bad request.");
    if (msg.type === "create") return create();
    if (msg.type === "watch") return watch(msg.code);
    if (msg.type === "check") return check(msg.code, msg.cid);
    if (msg.type === "join") return join(msg.code, msg.cid, msg.as);
    if (msg.type === "poll") return poll(msg);
    if (msg.type === "move") {
      return act(msg, (room, seat) => {
        const info = applyMove(room, seat, msg.move);
        if (!info) return null;
        room.last = { rev: room.rev + 1, kind: "move", data: info };
        return info;
      });
    }
    if (msg.type === "cash") {
      return act(msg, (room, seat) => {
        const info = applyCash(room, seat, msg.from);
        if (!info) return null;
        room.last = { rev: room.rev + 1, kind: "cash", data: info };
        return info;
      });
    }
    if (msg.type === "new") {
      return act(msg, (room) => {
        // Only reset on top of the position the requester was looking at, so a
        // double press does not wipe the fresh game.
        if (room.rev !== msg.rev) return null;
        room.game = snapshot(Chess.newGame());
        room.sans = [];
        room.last = { rev: room.rev + 1, kind: "new", data: null };
        return { reset: true };
      });
    }
    if (msg.type === "leave") {
      const code = cleanCode(msg.code);
      const cid = cleanId(msg.cid);
      // Only release the seat this tab held, so two tabs of one browser (which
      // share a tab id) do not kick each other out when one of them goes home.
      const seats = msg.seat === "w" || msg.seat === "b" ? [msg.seat] : SEATS;
      for (const seat of seats) {
        for (let i = 0; i < 5; i++) {
          const raw = await store.get(roomKey(code));
          if (!raw) break;
          const room = JSON.parse(raw);
          room.seats = owners(room);
          if (room.seats[seat] !== cid) break;
          room.seats[seat] = null;
          if (await store.cas(roomKey(code), raw, JSON.stringify(room), ROOM_TTL)) break;
        }
        const p = await store.get(presKey(code, seat));
        if (p === cid) await store.del(presKey(code, seat));
      }
      return { type: "left" };
    }
    return err("bad_request", "Unknown action.");
  }


  return { handle };
}


