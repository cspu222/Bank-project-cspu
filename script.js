"use strict";

// The PIN is never stored in plain text, only its PBKDF2-SHA256 hash (PIN: 0808).
const SALT = "atm-demo-salt-v1";
const ITERATIONS = 200000;
const PIN_HASH = "ae598957073c81c0f4052f319bad30e1f196fe1b1ce8e802509bb1b578a144fe";

const MAX_ATTEMPTS = 3;
const DAILY_LIMIT = 5000;
const LOCK_SECONDS = 10;

const account = { balance: 88058, withdrawnToday: 0, history: [] };
const state = { view: "pin", buffer: "", attempts: 0, mode: null, msg: "", msgType: "", busy: false, lock: 0 };

const screen = document.getElementById("screen");
const money = (n) => "$" + n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function hashPin(pin) {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", enc.encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: enc.encode(SALT), iterations: ITERATIONS, hash: "SHA-256" }, key, 256);
  return [...new Uint8Array(bits)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// Constant-time comparison to avoid timing attacks
function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function go(view, msg = "", msgType = "") {
  Object.assign(state, { view, buffer: "", msg, msgType });
  render();
}

function render() {
  const msg = `<div class="msg ${state.msgType}">${state.msg}</div>`;
  const back = `<button class="btn wide" data-action="back">Back</button>`;
  let html = "";

  switch (state.view) {
    case "pin":
      html = `<h2>Welcome</h2><p class="sub">Enter your 4-digit PIN</p>
        <div class="dots">${[0, 1, 2, 3].map((i) => `<span class="${i < state.buffer.length ? "on" : ""}"></span>`).join("")}</div>${msg}`;
      break;
    case "locked":
      html = `<h2>Card blocked</h2><p class="sub">Too many failed attempts.</p>
        <div class="big" style="color:var(--danger)">${state.lock}s</div>`;
      break;
    case "menu":
      html = `<h2>Select a service</h2>${msg}
        <div class="menu">
          <button class="btn" data-action="balance">Balance</button>
          <button class="btn" data-action="history">History</button>
          <button class="btn" data-action="deposit">Deposit</button>
          <button class="btn" data-action="withdraw">Withdraw</button>
          <button class="btn wide" data-action="exit">Exit</button>
        </div>`;
      break;
    case "amount":
      html = `<h2>${state.mode === "deposit" ? "Deposit" : "Withdraw"}</h2><p class="sub">Type the amount, then press Enter</p>
        <div class="amount">$${Number(state.buffer || 0).toLocaleString("en-US")}</div>${msg}
        <button class="btn wide" data-action="back">Cancel</button>`;
      break;
    case "balance":
      html = `<h2>Your balance</h2><div class="big">${money(account.balance)}</div>${back}`;
      break;
    case "history": {
      const rows = account.history.slice(-10).reverse().map((t) =>
        `<tr><td>${t.time}</td><td>${t.type}</td><td>${money(t.amount)}</td><td>${money(t.balance)}</td></tr>`).join("");
      html = `<h2>Last transactions</h2>` + (rows
        ? `<div class="table-wrap"><table><tr><th>Time</th><th>Type</th><th>Amount</th><th>Balance</th></tr>${rows}</table></div>`
        : `<p class="sub">No transactions yet.</p>`) + back;
      break;
    }
    case "bye":
      html = `<h2>Thank you</h2><p class="sub">Please take your card.</p>
        <button class="btn wide" data-action="restart">New session</button>`;
      break;
  }
  screen.innerHTML = html;
}

async function submitPin() {
  if (state.buffer.length < 4) return go("pin", "PIN must be 4 digits", "error");
  state.busy = true;
  const ok = safeEqual(await hashPin(state.buffer), PIN_HASH);
  state.busy = false;
  if (ok) { state.attempts = 0; return go("menu"); }

  state.attempts++;
  const left = MAX_ATTEMPTS - state.attempts;
  if (left > 0) return go("pin", `Incorrect PIN. ${left} attempt(s) left.`, "error");

  state.lock = LOCK_SECONDS;
  go("locked");
  const timer = setInterval(() => {
    if (--state.lock <= 0) { clearInterval(timer); state.attempts = 0; go("pin"); }
    else render();
  }, 1000);
}

function submitAmount() {
  const amount = Number(state.buffer);
  if (!amount) return flash("Enter a valid amount");
  const time = new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

  if (state.mode === "withdraw") {
    if (amount > account.balance) return flash("Insufficient funds.");
    const left = DAILY_LIMIT - account.withdrawnToday;
    if (amount > left) return flash(`Daily limit. You can withdraw ${money(left)} more.`);
    account.balance -= amount;
    account.withdrawnToday += amount;
  } else {
    account.balance += amount;
  }
  account.history.push({ time, type: state.mode.toUpperCase(), amount, balance: account.balance });
  go("menu", `Done. New balance: ${money(account.balance)}`, "ok");
}

function flash(text) {
  state.buffer = "";
  state.msg = text;
  state.msgType = "error";
  render();
}

function handleKey(key) {
  if (state.busy) return;
  const typing = state.view === "pin" || state.view === "amount";
  if (/^\d$/.test(key) && typing) {
    const max = state.view === "pin" ? 4 : 7;
    if (state.buffer.length < max) { state.buffer += key; state.msg = ""; render(); }
  } else if (key === "clear" && typing) {
    state.buffer = ""; state.msg = ""; render();
  } else if (key === "enter") {
    if (state.view === "pin") submitPin();
    else if (state.view === "amount") submitAmount();
  }
}

screen.addEventListener("click", (e) => {
  const action = e.target.dataset.action;
  if (!action) return;
  if (action === "deposit" || action === "withdraw") { state.mode = action; go("amount"); }
  else if (action === "back") go("menu");
  else if (action === "exit") go("bye");
  else if (action === "restart") go("pin");
  else go(action);
});

document.querySelector(".keypad").addEventListener("click", (e) => {
  if (e.target.dataset.key) handleKey(e.target.dataset.key);
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Backspace") handleKey("clear");
  else if (e.key === "Enter") handleKey("enter");
  else if (/^\d$/.test(e.key)) handleKey(e.key);
});

render();
