// Tiny RFC 6455 server-side WebSocket: enough for text messages, ping/pong and
// close. Keeps serve.js zero-dependency. Node's `ws` package is not needed for
// what this game does (small JSON messages, a handful of rooms).
import crypto from "node:crypto";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE = 1 << 16; // 64 KiB is far more than any client message here

class Conn {
  constructor(socket) {
    this.socket = socket;
    this.buf = Buffer.alloc(0);
    this.frags = [];
    this.closed = false;
    this.alive = true;
    this.handlers = { message: [], close: [] };
    socket.setNoDelay(true);
    socket.on("data", (d) => this.feed(d));
    socket.on("close", () => this.finish());
    socket.on("error", () => this.finish());
    socket.on("end", () => this.finish());
  }

  on(event, fn) {
    this.handlers[event].push(fn);
    return this;
  }

  emit(event, arg) {
    for (const fn of this.handlers[event]) {
      try {
        fn(arg);
      } catch (err) {
        console.error("ws handler failed:", err);
      }
    }
  }

  feed(data) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, data]) : data;
    while (!this.closed && this.parse()) {}
  }

  // Returns true when a whole frame was consumed and more may follow.
  parse() {
    const b = this.buf;
    if (b.length < 2) return false;
    const fin = (b[0] & 0x80) !== 0;
    const op = b[0] & 0x0f;
    const masked = (b[1] & 0x80) !== 0;
    let len = b[1] & 0x7f;
    let off = 2;
    if (len === 126) {
      if (b.length < 4) return false;
      len = b.readUInt16BE(2);
      off = 4;
    } else if (len === 127) {
      if (b.length < 10) return false;
      const big = b.readBigUInt64BE(2);
      if (big > BigInt(MAX_MESSAGE)) {
        this.close(1009);
        return false;
      }
      len = Number(big);
      off = 10;
    }
    if (len > MAX_MESSAGE) {
      this.close(1009);
      return false;
    }
    const maskLen = masked ? 4 : 0;
    if (b.length < off + maskLen + len) return false;

    let payload = b.subarray(off + maskLen, off + maskLen + len);
    if (masked) {
      const mask = b.subarray(off, off + 4);
      const out = Buffer.allocUnsafe(len);
      for (let i = 0; i < len; i++) out[i] = payload[i] ^ mask[i & 3];
      payload = out;
    }
    // copy the remainder so the old buffer can be collected
    this.buf = Buffer.from(b.subarray(off + maskLen + len));

    if (op === 0x8) {
      this.close(1000);
      return false;
    }
    if (op === 0x9) {
      this.frame(0xa, payload); // ping -> pong
      return true;
    }
    if (op === 0xa) {
      this.alive = true;
      return true;
    }
    if (op === 0x0) {
      if (this.frags.length === 0) return true;
      this.frags.push(payload);
      if (fin) {
        const whole = Buffer.concat(this.frags);
        this.frags = [];
        this.emit("message", whole.toString("utf8"));
      }
      return true;
    }
    if (op === 0x1 || op === 0x2) {
      if (fin) this.emit("message", payload.toString("utf8"));
      else {
        this.frags = [payload];
        this.fragOp = op;
      }
      return true;
    }
    return true;
  }

  frame(op, payload) {
    if (this.closed) return;
    const len = payload.length;
    let head;
    if (len < 126) {
      head = Buffer.from([0x80 | op, len]);
    } else if (len < 65536) {
      head = Buffer.alloc(4);
      head[0] = 0x80 | op;
      head[1] = 126;
      head.writeUInt16BE(len, 2);
    } else {
      head = Buffer.alloc(10);
      head[0] = 0x80 | op;
      head[1] = 127;
      head.writeBigUInt64BE(BigInt(len), 2);
    }
    try {
      this.socket.write(Buffer.concat([head, payload]));
    } catch {
      this.finish();
    }
  }

  send(text) {
    if (!this.closed) this.frame(0x1, Buffer.from(text, "utf8"));
  }

  // Marks the connection as needing a pong before the next sweep.
  ping() {
    this.alive = false;
    this.frame(0x9, Buffer.alloc(0));
  }

  close(code = 1000) {
    if (this.closed) return;
    const p = Buffer.alloc(2);
    p.writeUInt16BE(code, 0);
    this.frame(0x8, p);
    try {
      this.socket.end();
    } catch {}
    this.finish();
  }

  finish() {
    if (this.closed) return;
    this.closed = true;
    try {
      this.socket.destroy();
    } catch {}
    this.emit("close");
  }
}

// Completes the HTTP upgrade and hands a Conn to onConnection.
export function upgrade(req, socket, head, onConnection) {
  const key = req.headers["sec-websocket-key"];
  if (!key || String(req.headers.upgrade || "").toLowerCase() !== "websocket") {
    socket.write("HTTP/1.1 400 Bad Request\r\n\r\n");
    socket.destroy();
    return;
  }
  const accept = crypto.createHash("sha1").update(key + GUID).digest("base64");
  socket.write(
    "HTTP/1.1 101 Switching Protocols\r\n" +
    "Upgrade: websocket\r\n" +
    "Connection: Upgrade\r\n" +
    "Sec-WebSocket-Accept: " + accept + "\r\n\r\n"
  );
  const conn = new Conn(socket);
  onConnection(conn);
  if (head && head.length) conn.feed(head);
}
