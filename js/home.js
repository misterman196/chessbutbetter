// Home page: create or join an online game. The server hands out a four-letter
// code; both sides are then sent to game.html?code=CODE&as=w|b, which claims
// the seat and plays over the same /api/room endpoint.
import { api, clientId, Unreachable } from "./api.js";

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

const UNREACHABLE = "Can't reach the game server. Try again in a moment.";
const clean = (v) => String(v || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
const cid = clientId();

let watchTimer = null;
let watchId = 0; // bumped on every watch start/stop so late replies are ignored
let created = null; // code we are hosting from this page until the opponent joins
let busy = false;

const setMsg = (text) => { msgEl.textContent = text || ""; };

function go(code, as) {
  location.href = "game.html?code=" + encodeURIComponent(code) + "&as=" + as;
}

function stopWatch() {
  watchId += 1;
  clearTimeout(watchTimer);
  watchTimer = null;
}

function resetCreate() {
  stopWatch();
  created = null;
  busy = false;
  createBtn.hidden = false;
  createBtn.disabled = false;
  createBtn.textContent = "Create a game";
  codeBox.hidden = true;
}

function failCreate(text) {
  resetCreate();
  setMsg(text);
}

async function watch() {
  if (!created) return;
  const code = created;
  const id = ++watchId;
  try {
    const r = await api({ type: "watch", code, cid });
    if (id !== watchId || created !== code) return;
    if (!r.exists) {
      failCreate("That game has expired. Create a new one.");
      return;
    }
    if (r.opponent) {
      created = null;
      clearTimeout(watchTimer);
      createStatus.textContent = "Opponent joined — taking you to the board…";
      go(code, "w");
      return;
    }
    createStatus.textContent = "Waiting for your opponent…";
    watchTimer = setTimeout(watch, 1200);
  } catch (err) {
    if (id !== watchId || created !== code) return;
    if (err instanceof Unreachable) {
      createStatus.textContent = "Lost touch with the server — retrying…";
      watchTimer = setTimeout(watch, 2000);
      return;
    }
    failCreate("Something went wrong. Try again.");
  }
}

// Background tabs throttle timers (and phones freeze them), so look again the
// moment the host comes back to this page rather than waiting for the timer.
function nudgeWatch() {
  if (!created || document.hidden) return;
  clearTimeout(watchTimer);
  watch();
}
document.addEventListener("visibilitychange", nudgeWatch);
window.addEventListener("focus", nudgeWatch);
window.addEventListener("online", nudgeWatch);

createBtn.addEventListener("click", async () => {
  if (busy) return;
  busy = true;
  setMsg("");
  createBtn.disabled = true;
  createBtn.textContent = "Making a code…";
  try {
    const r = await api({ type: "create", cid });
    if (r.type !== "created" || !r.code) {
      failCreate(r.message || "Could not create a game.");
      return;
    }
    created = r.code;
    codeText.textContent = r.code;
    copyBtn.textContent = "Copy code";
    createStatus.textContent = "Waiting for your opponent…";
    createBtn.hidden = true;
    busy = false;
    codeBox.hidden = false;
    watchTimer = setTimeout(watch, 1200);
  } catch (err) {
    failCreate(err instanceof Unreachable ? UNREACHABLE : "Could not create a game.");
  }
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

joinForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  if (busy) return;
  const code = clean(codeInput.value);
  if (code.length !== 4) {
    setMsg("Codes are four letters, like ABCD.");
    codeInput.focus();
    return;
  }
  busy = true;
  setMsg("");
  joinBtn.disabled = true;
  joinBtn.textContent = "Joining…";
  try {
    const r = await api({ type: "check", code, cid });
    if (r.type === "found" && r.code) {
      go(r.code, "b");
      return;
    }
    busy = false;
    joinBtn.disabled = false;
    joinBtn.textContent = "Join";
    setMsg(r.message || "Could not join that game.");
  } catch (err) {
    busy = false;
    joinBtn.disabled = false;
    joinBtn.textContent = "Join";
    setMsg(err instanceof Unreachable ? UNREACHABLE : "Could not join that game.");
  }
});

codeInput.addEventListener("input", () => {
  const cleaned = clean(codeInput.value);
  if (codeInput.value !== cleaned) codeInput.value = cleaned;
  joinBtn.disabled = cleaned.length !== 4;
  if (msgEl.textContent) setMsg("");
});
