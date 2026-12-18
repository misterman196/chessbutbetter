// Vercel Function: the whole online game API is one POST endpoint.
// Storage is Upstash Redis (Marketplace integration -> KV_REST_API_URL /
// KV_REST_API_TOKEN); locally `node serve.js` mounts the same service on an
// in-memory store, so there is one implementation of the rules.
import { storeFromEnv } from "../js/store.js";
import { roomService } from "../js/rooms.js";

let service = null;

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  if (req.method !== "POST") {
    res.status(405).json({ type: "error", reason: "method", message: "POST only." });
    return;
  }
  try {
    if (!service) service = roomService(storeFromEnv(process.env));
    let body = req.body;
    if (typeof body === "string") body = JSON.parse(body || "{}");
    if (!body || typeof body !== "object") body = {};
    const out = await service.handle(body);
    res.status(200).json(out);
  } catch (err) {
    console.error("room api failed:", err);
    res.status(500).json({ type: "error", reason: "server", message: "Server hiccup — try again." });
  }
}
