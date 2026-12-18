// Zero-dependency local server: static files + the online game API.
// `node serve.js` then open http://localhost:8123. Online rooms live in memory
// here; on Vercel the same API runs as api/room.js on Upstash Redis.
// Set KV_REST_API_URL / KV_REST_API_TOKEN (e.g. from .env.local) to use Redis
// with this server too; CHESS_STORE=memory forces the in-memory store.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { storeFromEnv, memoryStore } from "./js/store.js";
import { roomService } from "./js/rooms.js";

const root = path.dirname(fileURLToPath(import.meta.url));
const port = Number(process.env.PORT) || 8123;
const types = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".png": "image/png",
  ".json": "application/json",
  ".svg": "image/svg+xml",
};

// serve.js always keeps rooms in its own memory unless explicitly told which
// store to use, so `node serve.js` works the same with or without .env.local.
const store = process.env.CHESS_STORE === "redis" ? storeFromEnv(process.env) : memoryStore();
const rooms = roomService(store);

function readBody(req, limit = 16384) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) {
        reject(new Error("too big"));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

const server = http.createServer(async (req, res) => {
  const url = decodeURIComponent((req.url || "/").split("?")[0]);

  if (url === "/api/room") {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    if (req.method !== "POST") {
      res.writeHead(405);
      res.end(JSON.stringify({ type: "error", reason: "method", message: "POST only." }));
      return;
    }
    try {
      const raw = await readBody(req);
      let body = {};
      try {
        body = JSON.parse(raw || "{}");
      } catch {}
      const out = await rooms.handle(body && typeof body === "object" ? body : {});
      res.writeHead(200);
      res.end(JSON.stringify(out));
    } catch (err) {
      console.error("room api failed:", err);
      res.writeHead(500);
      res.end(JSON.stringify({ type: "error", reason: "server", message: "Server hiccup — try again." }));
    }
    return;
  }

  const rel = url === "/" ? "/index.html" : url;
  const file = path.join(root, path.normalize(rel));
  if (!file.startsWith(root)) {
    res.writeHead(403);
    res.end("forbidden");
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("not found");
      return;
    }
    res.writeHead(200, { "Content-Type": types[path.extname(file)] || "application/octet-stream" });
    res.end(data);
  });
});

function lanAddresses() {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const net of list || []) {
      if (net.family === "IPv4" && !net.internal) out.push(net.address);
    }
  }
  return out;
}

server.listen(port, () => {
  console.log(`chess but better -> http://localhost:${port}`);
  for (const ip of lanAddresses()) {
    console.log(`  on this network   -> http://${ip}:${port}`);
  }
});
