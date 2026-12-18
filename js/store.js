// Two tiny key/value stores with the same async face: one lives in process
// memory (used by serve.js), one talks to Upstash Redis over its REST API
// (used by the Vercel function, credentials come from the Marketplace
// integration as KV_REST_API_URL / KV_REST_API_TOKEN).

export function memoryStore() {
  const data = new Map(); // key -> { value, expires }
  const alive = (k) => {
    const e = data.get(k);
    if (!e) return null;
    if (e.expires && e.expires <= Date.now()) {
      data.delete(k);
      return null;
    }
    return e;
  };
  return {
    async get(key) {
      const e = alive(key);
      return e ? e.value : null;
    },
    async getMany(keys) {
      return keys.map((k) => {
        const e = alive(k);
        return e ? e.value : null;
      });
    },
    async set(key, value, ttlMs) {
      data.set(key, { value, expires: ttlMs ? Date.now() + ttlMs : 0 });
    },
    async setNX(key, value, ttlMs) {
      if (alive(key)) return false;
      data.set(key, { value, expires: ttlMs ? Date.now() + ttlMs : 0 });
      return true;
    },
    async cas(key, expected, next, ttlMs) {
      const e = alive(key);
      if (!e || e.value !== expected) return false;
      data.set(key, { value: next, expires: ttlMs ? Date.now() + ttlMs : 0 });
      return true;
    },
    async del(key) {
      data.delete(key);
    },
  };
}

export function upstashStore(url, token) {
  const headers = { Authorization: `Bearer ${token}`, "Content-Type": "application/json" };
  const call = async (cmd) => {
    const res = await fetch(url, { method: "POST", headers, body: JSON.stringify(cmd) });
    if (!res.ok) throw new Error("store " + res.status);
    const body = await res.json();
    if (body.error) throw new Error("store: " + body.error);
    return body.result;
  };
  const str = (v) => (v === null || v === undefined ? null : String(v));

  const CAS = `local cur = redis.call('GET', KEYS[1])
if not cur then return 0 end
if cur ~= ARGV[1] then return 0 end
redis.call('SET', KEYS[1], ARGV[2], 'PX', ARGV[3])
return 1`;

  return {
    async get(key) {
      return str(await call(["GET", key]));
    },
    async getMany(keys) {
      const res = await fetch(url + "/pipeline", { method: "POST", headers, body: JSON.stringify(keys.map((k) => ["GET", k])) });
      if (!res.ok) throw new Error("store " + res.status);
      const body = await res.json();
      return body.map((b) => str(b.result));
    },
    async set(key, value, ttlMs) {
      await call(["SET", key, value, "PX", Math.max(1000, ttlMs || 1000)]);
    },
    async setNX(key, value, ttlMs) {
      const r = await call(["SET", key, value, "NX", "PX", Math.max(1000, ttlMs || 1000)]);
      return r === "OK";
    },
    async cas(key, expected, next, ttlMs) {
      const r = await call(["EVAL", CAS, 1, key, expected, next, Math.max(1000, ttlMs || 1000)]);
      return Number(r) === 1;
    },
    async del(key) {
      await call(["DEL", key]);
    },
  };
}

// Picks the store from the environment. Explicit env wins; otherwise Upstash
// when its Marketplace variables are present, else process memory.
export function storeFromEnv(env = process.env) {
  if (env.CHESS_STORE === "memory") return memoryStore();
  const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL;
  const token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;
  if (url && token) return upstashStore(url, token);
  return memoryStore();
}
