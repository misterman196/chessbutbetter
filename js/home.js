// Home page: create or join an online game. The server hands out a four-letter
// code; both sides are then sent to game.html?code=CODE, which seats them and
// plays the game over the same WebSocket.

const $ = (id) => document.getElementById(id);

const createBtn = $("createBtn");
const codeBox = $("codeBox");
const codeText = $("codeText");
const copyBtn = $("copyBtn");
const createStatus = $("createStatus");
const joinForm = $("joinForm");
const codeInput = $("codeInput");
const joinBtn = $("joinBtn");
const msgEl = $("onlineMsg");

const clean = (v) => String(v || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
const UNREACHABLE =
  "Can't reach the game server. Start it with `node serve.js` and open this page from there.";

let socket = null;
let created = null; // code we are hosting from this page, until the opponent joins

function setMsg(text) {
  msgEl.textContent = text || "";
}

function wsURL() {
  return (location.protocol === "https:" ? "wss://" : "ws://") + location.host + "/ws";
}

function dropSocket() {
  const old = socket;
  socket = null;
  if (old) {
    try {
      old.close();
    } catch {}
  }
}

function resetCreate() {
  created = null;
  createBtn.hidden = false;
  createBtn.disabled = false;
  createBtn.textContent = "Create a game";
  codeBox.hidden = true;
}

function failCreate(text) {
  dropSocket();
  resetCreate();
  setMsg(text);
}

function failJoin(text) {
  dropSocket();
  joinBtn.disabled = false;
  joinBtn.textContent = "Join";
  setMsg(text);
}

function connect(handlers) {
  dropSocket();
  let ws;
  try {
    ws = new WebSocket(wsURL());
  } catch {
    handlers.fail();
    return;
  }
  socket = ws;
  let opened = false;
  ws.onopen = () => {
    opened = true;
    handlers.open(ws);
  };
  ws.onmessage = (e) => {
    if (socket !== ws) return;
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    handlers.message(msg, ws);
  };
  ws.onclose = () => {
    if (socket !== ws) return;
    socket = null;
    if (!opened) handlers.fail();
    else if (handlers.close) handlers.close();
  };
}

createBtn.addEventListener("click", () => {
  setMsg("");
  createBtn.disabled = true;
  createBtn.textContent = "Making a code…";
  created = null;
  connect({
    open: (ws) => ws.send(JSON.stringify({ type: "create" })),
    message: (msg) => {
      if (msg.type === "created" && msg.code) {
        created = msg.code;
        codeText.textContent = msg.code;
        copyBtn.textContent = "Copy code";
        createStatus.textContent = "Waiting for your opponent…";
        createBtn.hidden = true;
        createBtn.disabled = false;
        createBtn.textContent = "Create a game";
        codeBox.hidden = false;
      } else if (msg.type === "opponent" && msg.present && created) {
        const code = created;
        created = null;
        createStatus.textContent = "Opponent joined — taking you to the board…";
        setTimeout(() => {
          location.href = "game.html?code=" + encodeURIComponent(code) + "&as=w";
        }, 300);
      } else if (msg.type === "error") {
        failCreate(msg.message || "Could not create a game.");
      }
    },
    fail: () => failCreate(UNREACHABLE),
    close: () => {
      if (created) failCreate("The server closed the connection. Try again.");
    },
  });
});

copyBtn.addEventListener("click", async () => {
  if (!created) return;
  try {
    await navigator.clipboard.writeText(created);
    copyBtn.textContent = "Copied";
  } catch {
    copyBtn.textContent = "Select the code above";
  }
  setTimeout(() => {
    copyBtn.textContent = "Copy code";
  }, 1800);
});

joinForm.addEventListener("submit", (e) => {
  e.preventDefault();
  const code = clean(codeInput.value);
  if (code.length !== 4) {
    setMsg("Codes are four letters, like ABCD.");
    codeInput.focus();
    return;
  }
  setMsg("");
  joinBtn.disabled = true;
  joinBtn.textContent = "Joining…";
  connect({
    open: (ws) => ws.send(JSON.stringify({ type: "check", code })),
    message: (msg) => {
      if (msg.type === "found" && msg.code) {
        location.href = "game.html?code=" + encodeURIComponent(msg.code) + "&as=b";
      } else if (msg.type === "error") {
        failJoin(msg.message || "Could not join that game.");
      }
    },
    fail: () => failJoin(UNREACHABLE),
    close: () => failJoin("The server closed the connection. Try again."),
  });
});

codeInput.addEventListener("input", () => {
  const cleaned = clean(codeInput.value);
  if (codeInput.value !== cleaned) codeInput.value = cleaned;
  joinBtn.disabled = cleaned.length !== 4;
  if (msgEl.textContent) setMsg("");
});
