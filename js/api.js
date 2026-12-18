// Shared client for the online API. One POST endpoint, /api/room, served by
// api/room.js on Vercel and by serve.js locally. Hosts like Vercel only run
// request/response functions (no WebSockets), so the board polls instead.
//
// If a realtime transport is ever added, only this file and the server's
// route need to learn about it; rooms.js holds all the rules.

export class Unreachable extends Error {}

export async function api(msg, opts = {}) {
  let res;
  try {
    res = await fetch("/api/room", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(msg),
      cache: "no-store",
      keepalive: !!opts.keepalive,
    });
  } catch {
    throw new Unreachable("unreachable");
  }
  if (!res.ok) throw new Unreachable("http " + res.status);
  try {
    return await res.json();
  } catch {
    throw new Unreachable("bad json");
  }
}

// A stable id for this tab. It is how the server tells "my tab came back"
// (reload, reconnect) from "somebody else wants my seat".
export function clientId() {
  try {
    let id = sessionStorage.getItem("cbb-cid");
    if (!id) {
      id = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
      sessionStorage.setItem("cbb-cid", id);
    }
    return id;
  } catch {
    return Math.random().toString(36).slice(2, 12);
  }
}
