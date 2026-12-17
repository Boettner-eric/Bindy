// A page for testing Bindy by hand in a real browser: the test plan, the
// elements it tests, a cross-site iframe for frame messaging, and a log of
// what the page itself sees.
//
//   npm run build && npm run playground
//
// Load dist/ unpacked, then open the printed URL. The ports are fixed so
// bindings scoped to these pages survive restarts.
import http from "node:http";

const TOP_PORT = Number(process.env.PLAYGROUND_PORT) || 8417;
const CHILD_PORT = TOP_PORT + 1;
// Different hosts make the iframe another site, as in the e2e tests.
const TOP = `http://127.0.0.1:${TOP_PORT}`;
const CHILD = `http://localhost:${CHILD_PORT}`;

const html = (body, headers = {}) => ({ body, headers: { "content-type": "text/html; charset=utf-8", ...headers } });

const KEY_LABEL = `function keyLabel(e) {
  const k = e.key === " " ? "Space" : e.key.length === 1 ? e.key.toLowerCase() : e.key;
  return (e.ctrlKey ? "ctrl+" : "") + (e.altKey ? "alt+" : "") + (e.metaKey ? "cmd+" : "") + (e.shiftKey ? "shift+" : "") + k;
}
const MODIFIERS = ["Shift", "Control", "Alt", "Meta", "CapsLock", "Fn"];`;

// --- The iframe: another site, with a frame of its own inside.
const childPage = () => html(`<!doctype html><meta charset="utf-8"><title>Bindy playground frame</title>
<style>
  body { font: 13px/1.4 system-ui, sans-serif; margin: 10px; background: #eef2fb; color: #1d2333; }
  .tag { margin: 0 0 8px; color: #5a6480; font-size: 12px; }
  button, input { font: inherit; padding: 4px 10px; }
  iframe { display: block; margin-top: 10px; border: 1px dashed #9aa6c4; width: 100%; height: 54px; background: #fff; }
</style>
<p class="tag">iframe · ${CHILD.replace("http://", "")} (another site)</p>
<button id="frame-btn">Frame button</button>
<input id="frame-field" placeholder="Frame field">
<iframe id="nested" src="${TOP}/grandchild"></iframe>
<script>
${KEY_LABEL}
const report = (pg) => parent.postMessage({ pg }, "${TOP}");
const nested = document.getElementById("nested");
document.getElementById("frame-btn").onclick = () => report({ kind: "click", what: "Frame button" });
let makingUp = false;
addEventListener("keydown", (e) => {
  if (!makingUp && !MODIFIERS.includes(e.key)) report({ kind: "key", where: "iframe", key: keyLabel(e), trusted: e.isTrusted });
});
addEventListener("message", (e) => {
  const d = e.data;
  if (e.source === nested.contentWindow && d && d.pg) return report(d.pg);
  // The page checks ask this frame to make up key presses, as an ad could.
  if (e.source === parent && d && typeof d.makeUpKeys === "string") {
    makingUp = true;
    for (const key of d.makeUpKeys) {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key, code: "Key" + key.toUpperCase(), bubbles: true, cancelable: true }));
    }
    makingUp = false;
    return;
  }
  // Bindy's only postMessage is the token hello. Anything else is a leak,
  // unless it's one of the page checks' own forgeries.
  if (d && typeof d.type === "string" && d.type.startsWith("bindy-") && d.type !== "bindy-hello" && !d.forged) {
    report({ kind: "leak", where: "iframe", type: d.type });
  }
});
</script>`);

const grandchildPage = () => html(`<!doctype html><meta charset="utf-8"><title>Bindy playground nested frame</title>
<style>body { font: 13px system-ui, sans-serif; margin: 8px; } button { font: inherit; padding: 4px 10px; }</style>
<button id="nested-btn">Nested button</button> <span style="color:#5a6480">a frame inside the iframe</span>
<script>
document.getElementById("nested-btn").onclick = () => parent.postMessage({ pg: { kind: "click", what: "Nested button" } }, "${CHILD}");
</script>`);

// No scripts and no inline styles allowed: Bindy's bar must still be styled.
const cspPage = () => html(`<!doctype html><meta charset="utf-8"><title>Bindy playground · strict CSP</title>
<h1>Strict CSP page</h1>
<p>This page allows no scripts and no inline styles, like many banks and GitHub.</p>
<p><a id="mark" href="#clicked">Mark as clicked</a>. When Bindy clicks it, the address ends in #clicked.</p>
<p><a href="/">Back to the test plan</a></p>`, {
  "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'none'",
});

// --- The plan. Each step: what to do, then what should happen.
const PLAN = [
  {
    id: "S", title: "Setup", minutes: 3,
    intro: "Run <code>npm run build</code> first. After any code change: <code>npm run build</code> (or keep <code>npm run watch</code> running), reload Bindy on the extensions page, then reload this tab. The Leader is ctrl+f until you change it.",
    steps: [
      ["Remove any older Bindy. On the browser's extensions page turn on Developer mode, choose Load unpacked, pick <code>dist/</code>, then reload this tab.", "A “bindy” chip shows in the bar at the bottom of the page."],
      ["On the extensions page open Bindy's service worker console, and open this page's console too.", "No red errors in either, now or later. Any error is a fail: mark the step you were on and paste the error in its note."],
    ],
  },
  {
    id: "F", title: "Frame messaging", minutes: 12,
    intro: "Frames now talk only through Bindy's service worker. The iframe on the bench is another site, with a frame of its own nested inside it. Watch the log: a red “leak” line is always a fail.",
    steps: [
      ["Quick-bind Archive to x: Leader, b, type the letter on Archive, press x.", "An “Archive” chip appears, and pressing x logs “click Archive”."],
      ["Click the iframe's blank area, then press x.", "“click Archive” is logged."],
      ["With focus still in the iframe, press q (not bound).", "Only “iframe saw q” is logged."],
      ["Click into Frame field and type x.", "x is typed. Archive doesn't fire."],
      ["Still in Frame field, press the Leader, then Escape.", "The layer opens and closes. Focus and the caret stay in the field."],
      ["Leader, b, click Frame button inside the iframe, press y.", "The pick doesn't click it (no log line), and a “Frame button” chip appears."],
      ["Press y once from this page, then once with focus in the iframe.", "“click Frame button” is logged each time."],
      ["Focus the iframe (not the field) and press x.", "Archive fires, and the iframe doesn't also see x (no “iframe saw x”)."],
      ["Leader, b, click Nested button (the frame inside the iframe), then Escape.", "Nothing is picked: only frames placed directly in the page can be bound. The nested button just clicks."],
      ["Focus the iframe, press the Leader, then z.", "The layer opens and stays open, and the iframe doesn't see z. Escape closes it."],
      ["Type x into Text field, Textarea, Editable text and Shadow field.", "x is typed each time. Archive never fires."],
      ["Run the page checks (after the steps above, so there are bindings to forge keys for).", "Every line is green: Bindy's UI is sealed off, and neither forged messages from the page nor keys made up inside the iframe click anything.", "checks"],
      ["Open the <a href=\"/csp\">strict CSP page</a>, quick-bind “Mark as clicked” to m, press m.", "The bar is styled, and the address ends in #clicked."],
      ["On the CSP page press Leader, s.", "Settings opens in a new tab."],
      ["Back here, leave the tab alone until the extensions page shows Bindy's service worker as inactive (about a minute), then press y.", "Frame button still clicks, maybe after a short pause."],
      ["Open this page in a second tab. Quick-bind Reply to r in one tab and Star to t in the other, right after each other.", "Both bindings show in both tabs and in settings."],
      ["Reload Bindy on the extensions page without reloading this tab. Press x, y, then Leader, s.", "No errors. x may still work, but y and settings quietly do nothing. After reloading the tab all three work."],
    ],
  },
  {
    id: "L", title: "Leader layer", minutes: 5,
    intro: "Clicking Pass or Fail closes the layer, so every step starts with the Leader.",
    steps: [
      ["Click Text field, type “ab”, press the Leader.", "The layer opens and the bar shows Bindy's keys. The caret stays after “ab”."],
      ["Click Text field, press the Leader, then q.", "Nothing is typed or logged, and the layer stays open."],
      ["Leader, h. Then Leader, h again.", "The bar hides and the layer closes. The second time the bar comes back."],
      ["Open the layer and close it three ways: Escape, the Leader again, a click on the page.", "Each one closes it."],
      ["In settings under Leader key, try some candidate keys. For each, check the keyboard map (palette, “keyboard map”) for what it takes over.", "The new key works straight away and the old one stops. Note the one you'd ship as the default."],
      ["In settings, set a browser shortcut for the leader (Set… opens the browser's shortcuts page). Tick “Page grabs every key” on the bench, then press that shortcut.", "The layer opens anyway: the page never sees a browser shortcut."],
      ["With the page still grabbing keys and the layer open, press k.", "Not sure: the page's listener runs before Bindy's, so I expect k to be grabbed and the layer to sit open. Note what happens, then untick the box."],
    ],
  },
  {
    id: "Q", title: "Quick bind", minutes: 6,
    steps: [
      ["Leader, b.", "Letters on the bench's buttons, including Shadow button. None on Disabled or Covered. The iframe gets none: you click inside it instead."],
      ["While the letters show, scroll the page.", "They stay on their elements."],
      ["Quick-bind Star to x, which Archive already uses.", "Bindy says x is taken. Press x again and it binds anyway."],
      ["Quick-bind anything to the Leader key.", "Refused."],
      ["Quick-bind anything to cmd+l (ctrl+l on Windows), then Escape.", "Warns that it's the browser's “Focus the address bar”."],
      ["Leader, b, Tab for the full flow: make a toggle on Play then Pause, key p. Press p twice.", "Play and Pause take turns (see the log)."],
      ["Click “Show Skip ad” and wait for it. In the full flow make an auto click on Skip ad, key a, then press a to turn it on.", "Skip ad is clicked once. Click “Show Skip ad” again: it's clicked once when it appears, not several times. Press a to turn it off."],
      ["Full flow: an emulate binding, j sends k. Press j.", "The log shows “page saw k (synthetic)”."],
      ["Full flow: a hint binding on / named Search. Press /.", "A Search chip shows in the bar, and “page saw /” is logged: the key still reaches the page."],
      ["Leader, e: rename Reply, give the Search hint another key, and delete the j emulate binding.", "Each change touches only that binding."],
    ],
  },
  {
    id: "P", title: "Command palette", minutes: 10,
    steps: [
      ["Leader, k, type “arch”, Enter.", "Archive is clicked and focus goes back where it was."],
      ["Open the palette and scroll its list fast with the trackpad, past both ends.", "Smooth, and the page behind doesn't move."],
      ["Type part of another tab's title, Enter.", "Switches to that tab."],
      ["Highlight “Copy page URL”, press Tab, then u.", "Bound behind the leader everywhere: Leader, u on another site copies that site's address."],
      ["Run Focus the first text field, Scroll down, Scroll up, Page down, Page up, Scroll to bottom, Scroll to top, Copy page link as Markdown (paste it in Textarea) and Print (cancel it).", "Each does what it says. The scroll commands move the plan, or the Scroll box once you've clicked into it."],
      ["Visit the CSP page and come back, then run Go back, Go forward, Reload and Reload without cache.", "Each works."],
      ["In a spare window with a few tabs (some of these close tabs), run every Tabs command.", "Each acts on the right tab. Close other tabs, Close tabs to the right and Close duplicate tabs only touch that window."],
      ["Run New window, New incognito window, Toggle full screen, Zoom in, Zoom out, Reset zoom, then Close window in the spare one.", "Each works. Tabs in the incognito window never show in a normal window's palette."],
      ["Open the palette and type “split”.", "Where the browser lets extensions split tabs, four Split commands show and “Split with a new tab” splits. Where it doesn't, they're left out. Note which you get."],
    ],
  },
  {
    id: "K", title: "Keyboard map", minutes: 4,
    steps: [
      ["Leader, k, “keyboard map”, Enter.", "Your keys (x, y…) are filled in, Bindy's are outlined, and browser and text-editing keys are marked too. The legend explains each."],
      ["Hold ctrl, then alt, cmd and shift.", "The map shows each layer while held and goes back on release."],
      ["Press the Leader.", "The leader layer: b, e, h, s, k and anything you bound behind the leader."],
      ["Point at or press x.", "A red dot: Archive and Star share x, and the panel says Archive runs."],
      ["On Star's row choose Change key and press a free key.", "The map reopens on the new key, and x has no dot."],
      ["Try a few of Dia's own shortcuts on this page.", "The map only knows Chrome's shortcuts, so Dia's are missing. Note the ones you use."],
    ],
  },
  {
    id: "T", title: "Settings", minutes: 5,
    steps: [
      ["Leader, s.", "Bindings are grouped by page, including 127.0.0.1:" + TOP_PORT + "/."],
      ["Turn Archive off, then press x on this tab.", "Nothing fires. Turn it back on and x works without a reload."],
      ["Record a new key for a binding with option (alt) plus a letter.", "It fires on that key here."],
      ["Change the theme and the layout.", "The bar updates in open tabs."],
      ["Export, delete a binding, then Import the file.", "The binding comes back."],
      ["Change Bindy's “bind” key from b to n.", "Leader, n starts quick bind, and Leader, b does nothing. Change it back."],
    ],
  },
  {
    id: "R", title: "Real sites", minutes: 10,
    steps: [
      ["GitHub (strict CSP, its own shortcuts): quick-bind a button.", "The bar looks right, the binding works, and GitHub's own keys (s, t) still work."],
      ["Gmail: quick-bind Archive, then write an email.", "The binding works, and typing in the editor is never taken."],
      ["YouTube: quick-bind Like, then press k, j, l with the player focused.", "The binding works, and the player's keys still do."],
      ["Google Docs: type a paragraph with Bindy on.", "No lost or doubled keys (Docs types into a hidden iframe)."],
      ["A page with embedded frames, like a CodePen demo: bind a button inside the result.", "Works like the bench iframe."],
    ],
  },
];

const planPage = () => html(`<!doctype html><html lang="en"><meta charset="utf-8">
<title>Bindy playground</title>
<style>
  :root { --text: #1d2333; --muted: #5a6480; --line: #dfe3ee; --pass: #1f8a4c; --fail: #c62f3b; --soft: #f5f7fc; }
  * { box-sizing: border-box; }
  body { margin: 0; font: 14px/1.5 system-ui, sans-serif; color: var(--text); display: grid; grid-template-columns: minmax(0, 1fr) 460px; }
  main { padding: 28px 36px 120px; max-width: 900px; }
  h1 { margin: 0 0 4px; font-size: 24px; }
  .sub { margin: 0 0 14px; color: var(--muted); }
  .summary { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; position: sticky; top: 0; background: #fff; padding: 10px 0; border-bottom: 1px solid var(--line); z-index: 1; }
  .summary b { margin-right: auto; font-weight: 600; }
  button { font: inherit; cursor: pointer; }
  .btn { padding: 4px 12px; border: 1px solid var(--line); border-radius: 6px; background: #fff; }
  section.part { margin-top: 26px; }
  section.part h2 { font-size: 17px; margin: 0 0 4px; }
  section.part h2 small { font-weight: 400; color: var(--muted); font-size: 13px; }
  .intro { margin: 0 0 8px; color: var(--muted); }
  ol.steps { list-style: none; margin: 0; padding: 0; }
  ol.steps li { display: grid; grid-template-columns: 34px minmax(0, 1fr) auto; gap: 10px; padding: 9px 0; border-top: 1px solid var(--line); }
  ol.steps li.pass { background: linear-gradient(90deg, #eaf7ef, transparent 60%); }
  ol.steps li.fail { background: linear-gradient(90deg, #fbeaec, transparent 60%); }
  .sid { font: 12px ui-monospace, monospace; color: var(--muted); padding-top: 2px; }
  .expect { color: var(--muted); }
  .expect::before { content: "→ "; }
  .marks { display: flex; gap: 4px; align-items: start; }
  .marks button { border: 1px solid var(--line); background: #fff; border-radius: 6px; padding: 2px 9px; font-size: 13px; }
  li.pass .mark-pass { background: var(--pass); border-color: var(--pass); color: #fff; }
  li.fail .mark-fail { background: var(--fail); border-color: var(--fail); color: #fff; }
  .note { grid-column: 2 / 4; width: 100%; padding: 5px 8px; border: 1px solid #e4b8bd; border-radius: 6px; font: inherit; }
  code { font: 12.5px ui-monospace, monospace; background: var(--soft); padding: 1px 4px; border-radius: 4px; }
  .checks { margin: 8px 0 0; padding: 0; list-style: none; font-size: 13px; }
  .checks li { padding: 2px 0; }
  .ok { color: var(--pass); } .bad { color: var(--fail); }

  aside { position: sticky; top: 0; height: 100vh; overflow: auto; background: var(--soft); border-left: 1px solid var(--line); padding: 18px 18px 90px; }
  aside h2 { margin: 0 0 10px; font-size: 16px; }
  .group { margin-bottom: 14px; }
  .label { font-size: 12px; color: var(--muted); margin-bottom: 4px; }
  .row { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; }
  .bench button { padding: 4px 10px; border: 1px solid #c3cadb; border-radius: 6px; background: #fff; }
  .bench input, .bench textarea, #editable { font: inherit; padding: 4px 8px; border: 1px solid #c3cadb; border-radius: 6px; background: #fff; }
  .bench textarea { width: 100%; height: 44px; }
  #editable { min-height: 30px; }
  .cover-wrap { position: relative; display: inline-block; }
  .cover { position: absolute; inset: -3px; border-radius: 6px; background: repeating-linear-gradient(45deg, rgba(90, 100, 128, .28) 0 6px, rgba(90, 100, 128, .12) 6px 12px); }
  #scrollbox { height: 90px; overflow: auto; border: 1px solid #c3cadb; border-radius: 6px; background: #fff; padding: 4px 8px; font-size: 12px; }
  #frame { width: 100%; height: 150px; border: 1px solid #c3cadb; border-radius: 6px; background: #fff; }
  #log { list-style: none; margin: 0; padding: 0; font: 12px/1.5 ui-monospace, monospace; max-height: 220px; overflow: auto; background: #fff; border: 1px solid var(--line); border-radius: 6px; }
  #log li { padding: 2px 8px; border-bottom: 1px solid #f0f2f7; }
  #log li.leak { color: #fff; background: var(--fail); }
  #log .t { color: var(--muted); margin-right: 6px; }
  #churn { display: none; }
  @media (max-width: 1100px) { body { grid-template-columns: 1fr; } aside { position: static; height: auto; border-left: 0; border-top: 1px solid var(--line); } }
</style>
<body>
<main>
  <h1>Bindy test plan</h1>
  <p class="sub">About an hour. Do each step, then mark it. A fail gets a note: say what happened instead. When you're done, Copy report and paste it to Claude. Marks stay in this browser until you reset them.</p>
  <div class="summary"><b id="count"></b><button class="btn" id="copy">Copy report</button><button class="btn" id="reset">Reset marks</button></div>
  <div id="plan"></div>
</main>

<aside class="bench">
  <h2>Test bench</h2>
  <div class="group">
    <div class="label">Buttons</div>
    <div class="row">
      <button id="archive" data-what="Archive">Archive</button>
      <button id="reply" data-what="Reply">Reply</button>
      <button id="star" data-what="Star">Star</button>
      <button id="play" data-what="Play">Play</button>
      <button id="pause" data-what="Pause" hidden>Pause</button>
      <button id="disabled-btn" disabled>Disabled</button>
      <span class="cover-wrap"><button id="covered" data-what="Covered">Covered</button><span class="cover" title="An overlay covers this button"></span></span>
    </div>
  </div>
  <div class="group">
    <div class="label">Text</div>
    <div class="row"><input id="field" placeholder="Text field"><span id="shadow-host"></span></div>
    <div class="row" style="margin-top:6px"><textarea id="notes" placeholder="Textarea"></textarea></div>
    <div id="editable" contenteditable="true" style="margin-top:6px">Editable text</div>
  </div>
  <div class="group">
    <div class="label">Appears late</div>
    <div class="row"><button id="spawn">Show Skip ad</button><span id="skip-slot"></span></div>
    <div id="churn"></div>
  </div>
  <div class="group">
    <div class="label">Scroll box (click into it first)</div>
    <div id="scrollbox" tabindex="0"></div>
  </div>
  <div class="group">
    <div class="label">Iframe</div>
    <iframe id="frame" src="${CHILD}/child"></iframe>
  </div>
  <div class="group">
    <label class="row"><input type="checkbox" id="grab"> Page grabs every key first</label>
  </div>
  <div class="group">
    <div class="label">What the page sees</div>
    <ol id="log"></ol>
  </div>
</aside>

<script>
${KEY_LABEL}
const PLAN = ${JSON.stringify(PLAN)};
const CHILD = ${JSON.stringify(CHILD)};
const STORE = "bindy-playground-marks";

// --- Log of what the page itself sees.
const counts = {};
const logEl = document.getElementById("log");
function log(text, cls) {
  const li = document.createElement("li");
  if (cls) li.className = cls;
  const t = document.createElement("span");
  t.className = "t";
  t.textContent = new Date().toTimeString().slice(0, 8);
  li.append(t, text);
  logEl.prepend(li);
  while (logEl.children.length > 80) logEl.lastChild.remove();
}
function clicked(what) {
  counts[what] = (counts[what] || 0) + 1;
  log("click " + what);
}

document.querySelectorAll("[data-what]").forEach((b) => b.addEventListener("click", () => clicked(b.dataset.what)));
const play = document.getElementById("play"), pause = document.getElementById("pause");
play.addEventListener("click", () => { play.hidden = true; pause.hidden = false; });
pause.addEventListener("click", () => { pause.hidden = true; play.hidden = false; });

const shadow = document.getElementById("shadow-host").attachShadow({ mode: "open" });
shadow.innerHTML = '<style>button,input{font:inherit;padding:4px 8px;border:1px solid #c3cadb;border-radius:6px;background:#fff}</style>' +
  '<button>Shadow button</button> <input placeholder="Shadow field" size="12">';
shadow.querySelector("button").addEventListener("click", () => clicked("Shadow button"));

document.getElementById("scrollbox").innerHTML = Array.from({ length: 40 }, (_, i) => "<div>Line " + (i + 1) + "</div>").join("");

// A button that appears late, followed by a burst of unrelated changes.
document.getElementById("spawn").addEventListener("click", () => {
  log("Skip ad coming in 2s");
  setTimeout(() => {
    if (document.getElementById("skip")) return;
    const b = document.createElement("button");
    b.id = "skip";
    b.textContent = "Skip ad";
    b.addEventListener("click", () => { clicked("Skip ad"); b.remove(); });
    document.getElementById("skip-slot").append(b);
    const churn = document.getElementById("churn");
    let n = 0;
    const t = setInterval(() => { churn.append(document.createElement("span")); b.dataset.n = n; if (++n > 40) clearInterval(t); }, 10);
  }, 2000);
});

// Keys that reach the page (Bindy stops the ones it handles in this frame).
addEventListener("keydown", (e) => {
  if (MODIFIERS.includes(e.key)) return;
  log("page saw " + keyLabel(e) + (e.isTrusted ? "" : " (synthetic)"));
});
// A page that swallows keys before anyone else, like some web apps.
function grab(e) {
  if (MODIFIERS.includes(e.key)) return;
  e.stopImmediatePropagation();
  e.stopPropagation();
  log("page grabbed " + keyLabel(e));
}
document.getElementById("grab").addEventListener("change", (e) => {
  if (e.target.checked) window.addEventListener("keydown", grab, true);
  else window.removeEventListener("keydown", grab, true);
});

// Reports from the iframe, and any Bindy message the page can see.
addEventListener("message", (e) => {
  const d = e.data;
  if (e.origin === CHILD && d && d.pg) {
    const pg = d.pg;
    if (pg.kind === "click") clicked(pg.what);
    else if (pg.kind === "key") log("iframe saw " + pg.key + (pg.trusted ? "" : " (synthetic)"));
    else if (pg.kind === "leak") log("leak: the iframe page got a " + pg.type + " message", "leak");
    return;
  }
  if (d && typeof d.type === "string" && d.type.startsWith("bindy-") && !d.forged) {
    log("leak: this page got a " + d.type + " message", "leak");
  }
});

// --- Page checks: what a hostile page could see or forge.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function runChecks(out) {
  out.innerHTML = "";
  const line = (ok, text) => {
    const li = document.createElement("li");
    li.className = ok ? "ok" : "bad";
    li.textContent = (ok ? "✓ " : "✗ ") + text;
    out.append(li);
    return ok;
  };
  const host = document.querySelector("bindy-ui");
  let all = line(!!host, "Bindy's UI element is on the page");
  all = line(!!host && host.shadowRoot === null, "its shadow root is closed, so the page can't read the bar") && all;
  const html = document.documentElement;
  const vars = [...html.style].filter((p) => p.startsWith("--bindy")).length + (getComputedStyle(html).getPropertyValue("--bindy-bg") ? 1 : 0);
  all = line(vars === 0 && !html.className, "nothing written onto the page's <html> (no theme variables or classes)") && all;

  const before = JSON.stringify(counts);
  const frame = document.getElementById("frame").contentWindow;
  const letters = "abcdefghijklmnopqrstuvwxyz0123456789/".split("");
  for (const key of letters) {
    const code = /[a-z]/.test(key) ? "Key" + key.toUpperCase() : /[0-9]/.test(key) ? "Digit" + key : "Slash";
    for (const mods of [{}, { ctrlKey: true }, { altKey: true }, { metaKey: true }]) {
      const k = { key, code, ctrlKey: false, metaKey: false, shiftKey: false, altKey: false, ...mods, forged: true };
      window.postMessage({ type: "bindy-keydown", ...k }, "*");
      window.postMessage({ type: "bindy-key", ...k }, "*");
      frame.postMessage({ type: "bindy-key", ...k }, "*");
    }
  }
  for (const selector of ["#frame-btn", "button"]) {
    frame.postMessage({ type: "bindy-dispatch", selector, forged: true }, "*");
    window.postMessage({ type: "bindy-dispatch", frameId: 1, selector, forged: true }, "*");
  }
  window.postMessage({ type: "bindy-open-settings", forged: true }, "*");
  await sleep(1000);
  const afterForged = JSON.stringify(counts);
  all = line(afterForged === before, "forged keys and clicks from the page clicked nothing" + (afterForged === before ? "" : ": " + before + " → " + afterForged)) && all;
  frame.postMessage({ makeUpKeys: "abcdefghijklmnopqrstuvwxyz" }, "*");
  await sleep(1000);
  const afterMadeUp = JSON.stringify(counts);
  all = line(afterMadeUp === afterForged, "keys made up by a script inside the iframe clicked nothing" + (afterMadeUp === afterForged ? "" : ": " + afterForged + " → " + afterMadeUp)) && all;
  return all;
}

// --- The checklist.
let marks = {};
try { marks = JSON.parse(localStorage.getItem(STORE)) || {}; } catch {}
const save = () => localStorage.setItem(STORE, JSON.stringify(marks));
const stepIds = [];

function render() {
  const root = document.getElementById("plan");
  root.innerHTML = "";
  for (const part of PLAN) {
    const sec = document.createElement("section");
    sec.className = "part";
    sec.innerHTML = "<h2>" + part.title + " <small>· about " + part.minutes + " min</small></h2>" + (part.intro ? '<p class="intro">' + part.intro + "</p>" : "");
    const ol = document.createElement("ol");
    ol.className = "steps";
    part.steps.forEach(([todo, expect, extra], i) => {
      const id = part.id + (i + 1);
      stepIds.push(id);
      const li = document.createElement("li");
      li.dataset.id = id;
      li.innerHTML = '<span class="sid">' + id + '</span><div><div>' + todo + '</div><div class="expect">' + expect + "</div></div>" +
        '<span class="marks"><button class="mark-pass" title="Passed">Pass</button><button class="mark-fail" title="Failed">Fail</button></span>';
      if (extra === "checks") {
        const box = li.children[1];
        const btn = document.createElement("button");
        btn.className = "btn";
        btn.style.marginTop = "6px";
        btn.textContent = "Run page checks";
        const out = document.createElement("ul");
        out.className = "checks";
        btn.addEventListener("click", async () => {
          btn.disabled = true;
          const ok = await runChecks(out);
          btn.disabled = false;
          mark(id, ok ? "pass" : "fail");
        });
        box.append(btn, out);
      }
      li.querySelector(".mark-pass").addEventListener("click", () => mark(id, marks[id]?.state === "pass" ? null : "pass"));
      li.querySelector(".mark-fail").addEventListener("click", () => mark(id, marks[id]?.state === "fail" ? null : "fail"));
      ol.append(li);
    });
    sec.append(ol);
    root.append(sec);
  }
  for (const id of stepIds) paint(id);
  count();
}

function mark(id, state) {
  if (state) marks[id] = { ...marks[id], state };
  else delete marks[id];
  save();
  paint(id);
  count();
}

function paint(id) {
  const li = document.querySelector('li[data-id="' + id + '"]');
  const m = marks[id];
  li.classList.toggle("pass", m?.state === "pass");
  li.classList.toggle("fail", m?.state === "fail");
  let note = li.querySelector(".note");
  if (m?.state === "fail" && !note) {
    note = document.createElement("input");
    note.className = "note";
    note.placeholder = "What happened instead?";
    note.value = m.note || "";
    note.addEventListener("input", () => { marks[id].note = note.value; save(); });
    li.append(note);
  } else if (m?.state !== "fail" && note) {
    note.remove();
  }
}

function tally() {
  const pass = stepIds.filter((id) => marks[id]?.state === "pass").length;
  const fail = stepIds.filter((id) => marks[id]?.state === "fail").length;
  return { pass, fail, left: stepIds.length - pass - fail };
}
function count() {
  const { pass, fail, left } = tally();
  document.getElementById("count").textContent = pass + " passed · " + fail + " failed · " + left + " to go";
}

function stripTags(s) { const d = document.createElement("div"); d.innerHTML = s; return d.textContent; }
document.getElementById("copy").addEventListener("click", async (e) => {
  const { pass, fail, left } = tally();
  const lines = ["Bindy test run, " + new Date().toLocaleString(), navigator.userAgent, pass + " passed · " + fail + " failed · " + left + " not run", ""];
  for (const part of PLAN) {
    part.steps.forEach(([todo, expect], i) => {
      const id = part.id + (i + 1);
      if (marks[id]?.state !== "fail") return;
      lines.push("FAIL " + id + ": " + stripTags(todo), "  expected: " + stripTags(expect), "  got: " + (marks[id].note || "(no note)"));
    });
  }
  const notRun = stepIds.filter((id) => !marks[id]);
  if (notRun.length) lines.push("", "Not run: " + notRun.join(", "));
  await navigator.clipboard.writeText(lines.join("\\n"));
  e.target.textContent = "Copied";
  setTimeout(() => (e.target.textContent = "Copy report"), 1500);
});
document.getElementById("reset").addEventListener("click", () => {
  if (!confirm("Clear every mark and note?")) return;
  marks = {};
  save();
  stepIds.length = 0;
  render();
});

render();
</script>
</body></html>`);

function serve(port, host, routes) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const route = routes[new URL(req.url, "http://x").pathname];
      if (!route) {
        res.writeHead(404, { "content-type": "text/plain" });
        res.end("not found");
        return;
      }
      const { body, headers } = route();
      res.writeHead(200, { "cache-control": "no-store", ...headers });
      res.end(body);
    });
    srv.on("error", reject);
    srv.listen(port, host, () => resolve(srv));
  });
}

try {
  await serve(TOP_PORT, "127.0.0.1", { "/": planPage, "/csp": cspPage, "/grandchild": grandchildPage });
  await serve(CHILD_PORT, "localhost", { "/child": childPage });
} catch (e) {
  console.error(e.code === "EADDRINUSE" ? `Port ${TOP_PORT} or ${CHILD_PORT} is busy. Is the playground already running? Or set PLAYGROUND_PORT.` : e);
  process.exit(1);
}
console.log(`Bindy playground: ${TOP}/`);
console.log(`(the iframe is served from ${CHILD}; Ctrl+C to stop)`);
