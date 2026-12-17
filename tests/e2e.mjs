// End-to-end checks for Bindy, driven over the Chrome DevTools Protocol with
// Node's built-in WebSocket: no dependencies.
//
//   npm run build && node tests/e2e.mjs [extension dir, default dist/]
//
// Needs a Chromium that still accepts --load-extension (branded Chrome no
// longer does). Set CHROMIUM to its executable, or install Playwright's build
// with `npx playwright install chromium` and it's found automatically.
// Screenshots go to a temp folder printed at the end.
import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { spawn } from "node:child_process";

const EXT = fs.realpathSync(process.argv[2] || path.join(import.meta.dirname, "../dist"));
const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "bindy-e2e-"));

function findChromium() {
  if (process.env.CHROMIUM) return process.env.CHROMIUM;
  const cache = process.platform === "darwin"
    ? path.join(os.homedir(), "Library/Caches/ms-playwright")
    : path.join(os.homedir(), ".cache/ms-playwright");
  const builds = fs.existsSync(cache)
    ? fs.readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort((a, b) => b.split("-")[1] - a.split("-")[1])
    : [];
  for (const build of builds) {
    const exe = process.platform === "darwin"
      ? path.join(cache, build, "chrome-mac/Chromium.app/Contents/MacOS/Chromium")
      : path.join(cache, build, "chrome-linux/chrome");
    if (fs.existsSync(exe)) return exe;
  }
  console.error("No Chromium found. Set CHROMIUM, or run: npx playwright install chromium");
  process.exit(2);
}
const CHROMIUM = findChromium();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = "") => { results.push({ name, ok, detail }); console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`); };

// Unpacked extension id: sha256 of the absolute path, first 32 hex digits mapped to a-p.
const EXT_ID = crypto.createHash("sha256").update(EXT).digest("hex").slice(0, 32).replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));

// --- Two origins: the top page on 127.0.0.1, the framed page on localhost (a different site).
function serve(html, headers = {}) {
  return new Promise((res) => {
    const srv = http.createServer((req, rsp) => { rsp.writeHead(200, { "content-type": "text/html", ...headers }); rsp.end(html(req.url)); });
    srv.listen(0, () => res(srv));
  });
}
let childPort;
const childSrv = await serve(() => `<!doctype html><body style="margin:0;height:200px;background:#eef">
<button id="ib" style="position:absolute;left:0;top:0;width:100px;height:40px" onclick="parent.postMessage({childClick:true},'*')">child</button>
<input id="ci" style="position:absolute;left:0;top:60px">
<script>addEventListener('message', e => {
  // The test page asks this frame to make up a key press, as an ad could.
  if (e.data && e.data.fireKey) return document.body.dispatchEvent(new KeyboardEvent('keydown', { key: e.data.fireKey, code: 'Key' + e.data.fireKey.toUpperCase(), bubbles: true }));
  if (e.source !== window) parent.postMessage({childSaw: e.data}, '*');
});
addEventListener('keydown', e => { if (e.isTrusted) parent.postMessage({childKey: e.key}, '*'); });
parent.postMessage({childReady:true}, '*');</script></body>`);
childPort = childSrv.address().port;
const topSrv = await serve(() => `<!doctype html><body style="margin:0;height:600px">
<button id="tb" style="width:100px;height:30px" onclick="topClicks++">top</button>
<input id="ti">
<iframe id="f" src="http://localhost:${childPort}/child.html" style="border:0;width:400px;height:200px;display:block;margin-top:20px"></iframe>
<script>var topClicks = 0, childClicks = 0, msgs = [];
addEventListener('message', e => { msgs.push({ data: e.data, self: e.source === window }); if (e.data && e.data.childClick) childClicks++; });</script></body>`);
const TOP = `http://127.0.0.1:${topSrv.address().port}/`;
const cspSrv = await serve(() => `<!doctype html><body><p>strict CSP page</p></body>`,
  { "content-security-policy": "default-src 'self'; style-src 'self'; script-src 'none'" });
const CSP_PAGE = `http://127.0.0.1:${cspSrv.address().port}/`;
// A button that appears late, then a burst of unrelated DOM changes.
const autoSrv = await serve(() => `<!doctype html><body><script>
var adClicks = 0;
setTimeout(() => { const b = document.createElement('button'); b.id = 'ad'; b.textContent = 'skip'; b.onclick = () => adClicks++; document.body.appendChild(b);
  let n = 0; const t = setInterval(() => { document.body.appendChild(document.createElement('span')); b.className = 'x' + n; if (++n > 40) clearInterval(t); }, 10); }, 1000);
</script></body>`);
const AUTO_SCOPE = `127.0.0.1:${autoSrv.address().port}/`;
const secondSrv = await serve(() => `<!doctype html><title>Bindy second tab</title><body><p>second</p></body>`);
const SECOND = `http://127.0.0.1:${secondSrv.address().port}/`;

// --- Launch Chromium with the extension.
const udd = fs.mkdtempSync(path.join(outDir, "profile-"));
const chrome = spawn(CHROMIUM, [
  "--headless=new", "--remote-debugging-port=0", `--user-data-dir=${udd}`,
  `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`,
  "--no-first-run", "--no-default-browser-check", "--window-size=800,600", "about:blank",
], { stdio: "ignore" });
let portFile = path.join(udd, "DevToolsActivePort");
for (let i = 0; i < 100 && !fs.existsSync(portFile); i++) await sleep(100);
await sleep(200);
const [port, wsPath] = fs.readFileSync(portFile, "utf8").trim().split("\n");
const ws = new WebSocket(`ws://127.0.0.1:${port}${wsPath}`);
await new Promise((r) => (ws.onopen = r));
let nextId = 0;
const pending = new Map();
const events = [];
ws.onmessage = (ev) => {
  const m = JSON.parse(ev.data);
  if (m.id) { const p = pending.get(m.id); pending.delete(m.id); m.error ? p.rej(new Error(m.error.message)) : p.res(m.result); }
  else events.push(m);
};
const send = (method, params = {}, sessionId) => new Promise((res, rej) => { const id = ++nextId; pending.set(id, { res, rej }); ws.send(JSON.stringify({ id, method, params, sessionId })); });
const targetOf = new Map();
async function open(url) {
  const { targetId } = await send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await send("Target.attachToTarget", { targetId, flatten: true });
  await send("Page.enable", {}, sessionId);
  await send("Runtime.enable", {}, sessionId);
  if (url !== "about:blank") await send("Page.navigate", { url }, sessionId);
  await sleep(800);
  targetOf.set(sessionId, targetId);
  return sessionId;
}
async function evaluate(s, expression) {
  const r = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true }, s);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}
const VK = { Escape: ["Escape", 27], Enter: ["Enter", 13], Tab: ["Tab", 9], Backspace: ["Backspace", 8], ArrowDown: ["ArrowDown", 40], ArrowUp: ["ArrowUp", 38] };
async function key(s, k, modifiers = 0) {
  const [code, vk] = VK[k] || ["Key" + k.toUpperCase(), k.toUpperCase().charCodeAt(0)];
  const text = !VK[k] && !modifiers ? k : undefined;
  const base = { key: k, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk, modifiers };
  await send("Input.dispatchKeyEvent", { ...base, type: text ? "keyDown" : "rawKeyDown", text }, s);
  await send("Input.dispatchKeyEvent", { ...base, type: "keyUp" }, s);
  await sleep(250);
}
async function click(s, x, y) {
  for (const type of ["mousePressed", "mouseReleased"]) await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: 1 }, s);
  await sleep(300);
}
// Bindy's UI is in a closed shadow root, which DevTools can still read.
// Elements whose class list has `cls`: [{ classes, text, attrs, backendNodeId }].
async function ui(s, cls) {
  await send("DOM.enable", {}, s);
  const { root } = await send("DOM.getDocument", { depth: -1, pierce: true }, s);
  const found = [];
  const textOf = (n) => (n.nodeType === 3 ? n.nodeValue : [...(n.shadowRoots || []), ...(n.children || [])].map(textOf).join(""));
  (function walk(n) {
    const attrs = {};
    for (let i = 0; i < (n.attributes || []).length; i += 2) attrs[n.attributes[i]] = n.attributes[i + 1];
    const classes = (attrs.class || "").split(/\s+/);
    if (classes.includes(cls)) found.push({ classes, text: textOf(n), attrs, backendNodeId: n.backendNodeId });
    for (const c of [...(n.shadowRoots || []), ...(n.children || [])]) walk(c);
  })(root);
  return found;
}
async function clickNode(s, node) {
  const { model } = await send("DOM.getBoxModel", { backendNodeId: node.backendNodeId }, s);
  const [x1, y1, , , x3, y3] = model.border;
  await click(s, (x1 + x3) / 2, (y1 + y3) / 2);
}
async function modifier(s, type, name, modifiers) {
  const [code, vk] = { Control: ["ControlLeft", 17], Meta: ["MetaLeft", 91], Shift: ["ShiftLeft", 16], Alt: ["AltLeft", 18] }[name];
  await send("Input.dispatchKeyEvent", { type, key: name, code, windowsVirtualKeyCode: vk, modifiers }, s);
  await sleep(150);
}

async function shot(s, name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, s);
  fs.writeFileSync(path.join(outDir, name), Buffer.from(data, "base64"));
}

try {
  // Seed bindings from an extension page, before the test page loads.
  let created = 1;
  const seed = (id, name, code, key, action, extra = {}) => ({
    id, name, hotkey: { code, mods: extra.mods || [], key }, trigger: "direct", show: extra.show || "always",
    scope: extra.scope || "/", action, enabled: extra.enabled ?? true, created: created++,
  });
  const seeded = [
    seed("b_top00001", "top", "KeyX", "x", { type: "click", selector: "#tb" }),
    seed("b_child001", "child", "KeyY", "y", { type: "click", selector: "#ib", iframe: "#f" }),
    seed("b_opt00001", "opt", "KeyK", "k", { type: "click", selector: "#tb" }, { mods: ["alt"], show: "layer" }),
    seed("b_off00001", "off", "KeyW", "w", { type: "click", selector: "#tb" }, { enabled: false }),
    seed("b_auto0001", "skip ad", "KeyA", "a", { type: "autoClick", selector: "#ad", active: true }, { scope: AUTO_SCOPE }),
  ];
  const ext = await open(`chrome-extension://${EXT_ID}/settings.html`);
  await evaluate(ext, `chrome.storage.local.set({ bindings: ${JSON.stringify(Object.fromEntries(seeded.map((b) => [b.id, b])))} })`);
  // Close it: openOptionsPage would otherwise just refocus this tab.
  await send("Target.closeTarget", { targetId: targetOf.get(ext) });
  const page = await open(TOP);
  await send("Emulation.setFocusEmulationEnabled", { enabled: true }, page);
  await sleep(700);
  const frameRect = await evaluate(page, `(() => { const r = document.getElementById('f').getBoundingClientRect(); return { x: r.x, y: r.y }; })()`);
  const blankTop = () => click(page, 600, 520);
  const inFrameBlank = () => click(page, frameRect.x + 300, frameRect.y + 150);

  await blankTop();
  await key(page, "x");
  check("hotkey clicks a top-frame element", (await evaluate(page, "topClicks")) === 1);

  await key(page, "y");
  check("hotkey clicks an element inside a cross-origin iframe", (await evaluate(page, "childClicks")) === 1);

  // macOS Option+K types "˚"; the binding follows the physical key.
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "˚", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 1 }, page);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "˚", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 1 }, page);
  await sleep(300);
  check("an Option-key binding fires on the physical key", (await evaluate(page, "topClicks")) === 2);
  await key(page, "w");
  check("a turned-off binding doesn't fire", (await evaluate(page, "topClicks")) === 2);

  await inFrameBlank();
  await key(page, "x");
  await sleep(300);
  check("hotkey pressed while focus is inside the iframe still fires", (await evaluate(page, "topClicks")) === 3);
  await key(page, "q"); // unbound, typed inside the iframe
  await sleep(300);

  // S3: nothing typed in the iframe reached the page's own scripts.
  const leaked = await evaluate(page, `msgs.filter(m => !m.self && m.data && typeof m.data.type === 'string' && m.data.type.startsWith('bindy-')).map(m => m.data.type + ':' + (m.data.key ?? ''))`);
  check("S3 page scripts saw no keystrokes from the iframe", leaked.length === 0, leaked.join(", "));
  {
    const childSaw = await evaluate(page, `msgs.filter(m => m.data && m.data.childSaw).map(m => m.data.childSaw.type)`);
    check("iframe page saw only the token hello, nothing else", childSaw.every((t) => t === "bindy-hello"), childSaw.join(", ") || "nothing");
    // x is bound and ran above; q isn't bound, so the frame's page gets it.
    const childKeys = await evaluate(page, `msgs.filter(m => m.data && m.data.childKey).map(m => m.data.childKey)`);
    check("a bound key pressed in the iframe doesn't also reach the iframe's page", !childKeys.includes("x") && childKeys.includes("q"), childKeys.join(", "));
  }

  // A script in the iframe makes up a bound key press.
  {
    const before = await evaluate(page, "topClicks");
    await evaluate(page, `document.getElementById('f').contentWindow.postMessage({ fireKey: 'x' }, '*')`);
    await sleep(600);
    check("a key made up by a script in the iframe doesn't fire a binding", (await evaluate(page, "topClicks")) === before);
  }

  // S1: the page forges a dispatch into the iframe.
  const before = await evaluate(page, "childClicks");
  await evaluate(page, `document.getElementById('f').contentWindow.postMessage({ type: 'bindy-dispatch', selector: '#ib' }, '*')`);
  await sleep(600);
  check("S1 forged bindy-dispatch from the page does NOT click inside the iframe", (await evaluate(page, "childClicks")) === before);

  // S2: the page forges a keydown to the top frame.
  const topBefore = await evaluate(page, "topClicks");
  await evaluate(page, `window.postMessage({ type: 'bindy-keydown', key: 'x', ctrlKey: false, metaKey: false, shiftKey: false, altKey: false }, '*')`);
  await sleep(600);
  check("S2 forged bindy-keydown from the page does NOT fire a hotkey", (await evaluate(page, "topClicks")) === topBefore);

  {
    // S4: UI sealed in a closed shadow root, nothing written onto <html>.
    const dom = await evaluate(page, `({ host: !!document.querySelector('bindy-ui'), open: document.querySelector('bindy-ui')?.shadowRoot !== null,
      bar: !!document.querySelector('.bindy-bar'), htmlStyle: document.documentElement.getAttribute('style'), htmlClass: document.documentElement.className,
      rootVar: getComputedStyle(document.documentElement).getPropertyValue('--bindy-bg') })`);
    check("S4 UI is in a closed shadow root", dom.host && !dom.open && !dom.bar, JSON.stringify(dom));
    check("S4 no theme variables or classes on the page's <html>", !dom.htmlStyle && !dom.htmlClass && !dom.rootVar);
    const war = await evaluate(page, `Promise.all([
      fetch('chrome-extension://${EXT_ID}/settings.html').then(() => 'loaded', () => 'blocked'),
      fetch('chrome-extension://${EXT_ID}/fonts/FiraCode-Regular.woff2').then(() => 'loaded', () => 'blocked')])`);
    check("S4 settings.html is no longer reachable from web pages", war[0] === "blocked", war[0]);
    check("font is still reachable for the bar", war[1] === "loaded", war[1]);
    await shot(page, "bar.png");

    // The layer: the leader (ctrl+f) opens it from inside a text field without
    // moving focus. Unbound keys are swallowed and it stays open; Escape shuts it.
    const ti = await evaluate(page, `(() => { const r = document.getElementById('ti').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await click(page, ti.x, ti.y);
    const leader = () => key(page, "f", 2);
    await leader();
    await shot(page, "layer.png");
    await key(page, "q");
    await key(page, "q");
    const whileOpen = await evaluate(page, `({ id: document.activeElement.id, value: document.getElementById('ti').value })`);
    await key(page, "Escape");
    await key(page, "q");
    const afterEsc = await evaluate(page, `({ id: document.activeElement.id, value: document.getElementById('ti').value })`);
    check("the leader opens the layer without moving focus; unbound keys stay in the layer", whileOpen.id === "ti" && whileOpen.value === "", JSON.stringify(whileOpen));
    check("Escape closes the layer", afterEsc.id === "ti" && afterEsc.value === "q", JSON.stringify(afterEsc));

    // A bound key runs and closes the layer.
    const t0 = await evaluate(page, "topClicks");
    await leader();
    await key(page, "q"); // unbound: layer stays open
    await key(page, "x");
    await key(page, "q"); // layer closed: types
    const afterRun = await evaluate(page, `({ clicks: topClicks, value: document.getElementById('ti').value })`);
    check("a bound key in the layer runs, then the layer closes", afterRun.clicks === t0 + 1 && afterRun.value === "qq", JSON.stringify(afterRun));

    // From inside the iframe: the leader and the next key reach the top frame.
    await inFrameBlank();
    await leader();
    await key(page, "x");
    await sleep(300);
    check("the layer works with focus inside the iframe", (await evaluate(page, "topClicks")) === t0 + 2);
    await click(page, ti.x, ti.y);

    // Settings open through the service worker: leader, s.
    await leader();
    await key(page, "s");
    await sleep(800);
    const { targetInfos } = await send("Target.getTargets");
    const settingsTabs = targetInfos.filter((t) => t.type === "page" && t.url.endsWith("/settings.html")).length;
    check("leader, s → Open settings page opens the options page", settingsTabs === 1, `${settingsTabs} settings tabs`);
    check("focus stays in the input", (await evaluate(page, "document.activeElement.id")) === "ti");

    // Quick bind across the frame boundary: leader b, click the iframe's
    // button, press z. The name comes from the button.
    await blankTop();
    await leader();
    await key(page, "b");
    await shot(page, "quickbind.png");
    await click(page, frameRect.x + 50, frameRect.y + 20); // the iframe's button
    await sleep(500);
    await key(page, "z");
    await sleep(500);
    const ext2 = await open(`chrome-extension://${EXT_ID}/settings.html`);
    const store = await evaluate(ext2, `chrome.storage.local.get(null)`);
    const saved = Object.values(store.bindings || {}).find((b) => b.hotkey.key === "z") || null;
    check("binding picked inside the iframe is saved with its iframe selector", saved?.action.iframe === "#f" && saved?.action.selector === "#ib" && saved?.name === "child" && saved?.hotkey.code === "KeyZ" && saved?.scope === `${new URL(TOP).host}/`, JSON.stringify(saved));

    // The worker applies writes one at a time: none of these may be lost.
    const results = await evaluate(ext2, `Promise.all(Array.from({ length: 12 }, (_, i) => chrome.runtime.sendMessage({ type: "bindy-store", op: "put", binding: {
      id: "b_burst" + i, name: "burst" + i, hotkey: { code: "Digit" + (i % 10), mods: ["alt"], key: String(i % 10) }, trigger: "direct", show: "layer",
      scope: "burst.test/", action: { type: "hint" }, enabled: true } })))`);
    const burst = Object.keys((await evaluate(ext2, `chrome.storage.local.get("bindings")`)).bindings).filter((id) => id.startsWith("b_burst")).length;
    check("12 simultaneous writes through the worker are all kept", results.every((r) => r?.ok) && burst === 12, `${burst} kept`);
    const bad = await evaluate(ext2, `chrome.runtime.sendMessage({ type: "bindy-store", op: "put", binding: { id: "b_badone", name: "x", hotkey: { code: "KeyQ", mods: [], key: "q" }, trigger: "direct", show: "always", scope: "/", action: { type: "toggle", selector: "#a" }, enabled: true } })`);
    check("the worker refuses an invalid binding", bad?.ok === false, JSON.stringify(bad));
    await evaluate(ext2, `Promise.all(Array.from({ length: 12 }, (_, i) => chrome.runtime.sendMessage({ type: "bindy-store", op: "delete", id: "b_burst" + i })))`);
    const c0 = await evaluate(page, "childClicks");
    await blankTop();
    await key(page, "z");
    await sleep(400);
    check("the new iframe binding works", (await evaluate(page, "childClicks")) === c0 + 1);
    check("picking did not click the iframe button itself", c0 === 1, `childClicks before z: ${c0}`);

    // Edit flow: leader e, pick the new binding (3rd: x, y, z), Edit name, rename.
    await leader();
    await key(page, "e");
    await key(page, "j"); await key(page, "j");
    await shot(page, "edit-modal.png");
    await key(page, "Enter");
    await key(page, "Enter"); // Edit name
    await sleep(200);
    await send("Input.insertText", { text: "kidd" }, page);
    await key(page, "y"); // bound to the child button: must type, not click
    await key(page, "Enter");
    await sleep(500);
    const renamed = Object.values((await evaluate(ext2, `chrome.storage.local.get("bindings")`)).bindings).find((b) => b.hotkey.key === "z");
    check("ctrl+e renames a binding through the wizard", renamed?.name === "kiddy" && renamed?.id === saved?.id, renamed?.name);
    check("a bound key typed into the wizard types instead of firing", (await evaluate(page, "childClicks")) === c0 + 1);

    // Quick bind by hint: leader b, type the top button's hint ("s", the
    // first target), then x (taken: warned, not saved), then u.
    await blankTop();
    const before = Object.keys((await evaluate(ext2, `chrome.storage.local.get("bindings")`)).bindings).length;
    await leader();
    await key(page, "b");
    await key(page, "s");
    await key(page, "x");
    const afterClash = Object.keys((await evaluate(ext2, `chrome.storage.local.get("bindings")`)).bindings).length;
    await shot(page, "quickbind-clash.png");
    await key(page, "u");
    await sleep(400);
    const hinted = Object.values((await evaluate(ext2, `chrome.storage.local.get("bindings")`)).bindings).find((b) => b.hotkey.key === "u");
    check("quick bind by hint: a taken key is flagged, not saved", afterClash === before, `${before} -> ${afterClash}`);
    check("quick bind by hint saves a named click binding", hinted?.name === "top" && hinted?.action.selector === "#tb" && hinted?.trigger === "direct", JSON.stringify(hinted));
    const t1 = await evaluate(page, "topClicks");
    await key(page, "u");
    check("the hinted binding works", (await evaluate(page, "topClicks")) === t1 + 1);

    // Pressing a taken key twice uses it anyway (warn, don't block).
    await leader();
    await key(page, "b");
    await key(page, "a"); // second hint: the text field
    await key(page, "y"); // taken by "child"
    await key(page, "y");
    await sleep(400);
    const twice = Object.values((await evaluate(ext2, `chrome.storage.local.get("bindings")`)).bindings).filter((b) => b.hotkey.key === "y");
    check("pressing a taken key again binds it anyway", twice.length === 2 && twice.some((b) => b.action.selector === "#ti" && b.name === "input"), JSON.stringify(twice.map((b) => [b.name, b.action.selector])));

    // Tab switches quick bind to the full flow; its dialog takes the keys.
    await leader();
    await key(page, "b");
    await key(page, "Tab");
    await key(page, "x");
    const inWizard = await evaluate(page, "topClicks");
    await key(page, "Escape");
    await key(page, "x");
    check("Tab opens the full flow, Escape leaves it", inWizard === t1 + 1 && (await evaluate(page, "topClicks")) === t1 + 2, `${inWizard}, ${await evaluate(page, "topClicks")}`);

    // The command palette: leader k, type, then Enter to run or Tab to bind.
    const stored = async () => Object.values((await evaluate(ext2, `chrome.storage.local.get("bindings")`)).bindings);
    const palette = async (text, finalKey = "Enter", s = page) => {
      await key(s, "f", 2);
      await key(s, "k");
      await send("Input.insertText", { text }, s);
      await sleep(200);
      if (finalKey) await key(s, finalKey);
    };
    await click(page, ti.x, ti.y);
    const t2 = await evaluate(page, "topClicks");
    await palette("top", null);
    await shot(page, "palette.png");
    await key(page, "Enter");
    check("palette: Enter runs a binding on this page, then focus goes back", (await evaluate(page, "topClicks")) === t2 + 1 && (await evaluate(page, "document.activeElement.id")) === "ti");

    await blankTop();
    await palette("click hint");
    await shot(page, "palette-hints.png");
    await key(page, "s");
    check("palette: Click an element by hint clicks the hinted element", (await evaluate(page, "topClicks")) === t2 + 2);

    await blankTop();
    await palette("focus text");
    check("palette: Focus the first text field", (await evaluate(page, "document.activeElement.id")) === "ti");

    await send("Browser.grantPermissions", { permissions: ["clipboardReadWrite", "clipboardSanitizedWrite"], origin: new URL(TOP).origin });
    await palette("copy url");
    await sleep(300);
    const copied = await evaluate(page, "navigator.clipboard.readText().catch((e) => 'error: ' + e.message)");
    check("palette: Copy page URL", copied === TOP, copied);

    // Tab binds a command. A plain key goes behind the leader, on every page.
    await blankTop();
    const pageTabId = await evaluate(ext2, `chrome.tabs.query({}).then((ts) => ts.find((t) => t.url.startsWith(${JSON.stringify(TOP)})).id)`);
    await palette("zoom in", "Tab");
    await key(page, "i");
    await sleep(400);
    const zoomBinding = (await stored()).find((b) => b.action.type === "builtin" && b.action.name === "zoomIn");
    check("palette: Tab binds a plain key to a command, behind the leader, on every page",
      zoomBinding?.trigger === "leader" && zoomBinding.scope === "/" && zoomBinding.hotkey.code === "KeyI" && zoomBinding.name === "zoom in", JSON.stringify(zoomBinding));
    await leader();
    await key(page, "i");
    await sleep(400);
    const zoomed = await evaluate(ext2, `chrome.tabs.getZoom(${pageTabId})`);
    await palette("reset zoom");
    await sleep(400);
    const reset = await evaluate(ext2, `chrome.tabs.getZoom(${pageTabId})`);
    check("the bound browser command runs (zoom 110%); the palette resets it", zoomed === 1.1 && reset === 1, `${zoomed} → ${reset}`);

    // A key with a modifier is bound directly.
    await palette("pin", "Tab");
    await key(page, "p", 1); // alt+p
    await sleep(400);
    const pinBinding = (await stored()).find((b) => b.action.type === "builtin" && b.action.name === "togglePin");
    await key(page, "p", 1);
    await sleep(400);
    const pinned = await evaluate(ext2, `chrome.tabs.get(${pageTabId}).then((t) => t.pinned)`);
    await palette("pin");
    await sleep(400);
    const unpinned = await evaluate(ext2, `chrome.tabs.get(${pageTabId}).then((t) => !t.pinned)`);
    check("a key with ctrl/alt is bound directly; pin by key, unpin from the palette", pinBinding?.trigger === "direct" && pinned && unpinned, `${pinBinding?.trigger} ${pinned} ${unpinned}`);

    // New tab, then the tab switcher and last used tab.
    const pageIds = new Set((await send("Target.getTargets")).targetInfos.filter((t) => t.type === "page").map((t) => t.targetId));
    await palette("new tab");
    await sleep(600);
    const fresh = (await send("Target.getTargets")).targetInfos.filter((t) => t.type === "page" && !pageIds.has(t.targetId));
    check("palette: New tab opens a tab", fresh.length === 1, fresh.map((t) => t.url).join(", "));
    for (const t of fresh) await send("Target.closeTarget", { targetId: t.targetId });
    // A background tab in the same window, then attach to it.
    await evaluate(ext2, `chrome.tabs.get(${pageTabId}).then((t) => chrome.tabs.create({ windowId: t.windowId, url: ${JSON.stringify(SECOND)}, active: false }))`);
    // The palette finds it by title, so wait until it has one.
    await evaluate(ext2, `(async () => { for (let i = 0; i < 50; i++) {
      if ((await chrome.tabs.query({ url: ${JSON.stringify(SECOND)} }))[0]?.title === "Bindy second tab") return;
      await new Promise((r) => setTimeout(r, 100)); } })()`);
    const secondTarget = (await send("Target.getTargets")).targetInfos.find((t) => t.type === "page" && t.url === SECOND);
    const { sessionId: second } = await send("Target.attachToTarget", { targetId: secondTarget.targetId, flatten: true });
    await send("Runtime.enable", {}, second);
    await send("Emulation.setFocusEmulationEnabled", { enabled: true }, second);
    // Headless tabs all report "visible", so ask the browser which is active.
    const activeUrl = () => evaluate(ext2, `(async () => { const t = await chrome.tabs.get(${pageTabId});
      return (await chrome.tabs.query({ windowId: t.windowId, active: true }))[0]?.url; })()`);
    await evaluate(ext2, `chrome.tabs.update(${pageTabId}, { active: true })`);
    await sleep(300);
    const startUrl = await activeUrl();
    await palette("bindy second", null);
    await shot(page, "palette-tabs.png");
    await key(page, "Enter");
    await sleep(500);
    const switchedTo = await activeUrl();
    check("palette: lists open tabs and switches to one", startUrl === TOP && switchedTo === SECOND, `${startUrl} → ${switchedTo}`);
    await palette("last used", "Enter", second);
    await sleep(500);
    const backTo = await activeUrl();
    check("Last used tab goes back", backTo === TOP, backTo);

    for (const b of [zoomBinding, pinBinding]) if (b) await evaluate(ext2, `chrome.runtime.sendMessage({ type: "bindy-store", op: "delete", id: ${JSON.stringify(b.id)} })`);

    // The keyboard map, from the palette.
    await blankTop();
    await palette("keyboard map");
    await sleep(300);
    const mapKey = async (code) => (await ui(page, "bindy-km__key")).find((k) => k.attrs["data-code"] === code);
    const mapOpen = async () => (await ui(page, "bindy-km")).length === 1;
    const xKey = await mapKey("KeyX");
    check("keyboard map: opens from the palette and shows this page's bindings", (await mapOpen()) && xKey?.classes.includes("bindy-km__key--user") && /top/.test(xKey.text), JSON.stringify(xKey));
    await shot(page, "keymap.png");

    await modifier(page, "rawKeyDown", "Control", 2);
    const ctrlF = await mapKey("KeyF");
    await shot(page, "keymap-ctrl.png");
    await modifier(page, "keyUp", "Control", 0);
    const plainF = await mapKey("KeyF");
    check("holding ctrl shows the ctrl layer: the leader takes over a text-editing key",
      /^Open the leader layer · Forward a character/.test(ctrlF?.attrs.title) && /leader/.test(ctrlF.text) && ctrlF.classes.includes("bindy-km__key--takeover") && !/leader/.test(plainF?.text),
      `${ctrlF?.attrs.title} / ${plainF?.text}`);

    await key(page, "f", 2);
    const leaderB = await mapKey("KeyB");
    await shot(page, "keymap-leader.png");
    await key(page, "f", 2);
    check("the leader key switches to the leader layer and back", leaderB?.attrs.title === "Bind a new shortcut" && leaderB.text === "bbind" && (await mapKey("KeyB"))?.text === "b", leaderB?.text);

    // A second binding on x never runs; pressing x shows why, without clicking.
    const clicksBefore = await evaluate(page, "topClicks");
    const dup = seed("b_dup00001", "dup", "KeyX", "x", { type: "click", selector: "#tb" });
    dup.created = Date.now();
    await evaluate(ext2, `chrome.runtime.sendMessage({ type: "bindy-store", op: "put", binding: ${JSON.stringify(dup)} })`);
    await sleep(400);
    await key(page, "x");
    const xConflict = await mapKey("KeyX");
    const detail = (await ui(page, "bindy-km__detail"))[0]?.text || "";
    check("a binding that never runs is marked, and keys go to the map, not the page",
      xConflict?.classes.includes("bindy-km__key--conflict") && xConflict.classes.includes("bindy-km__key--selected") && /“dup” never runs: “top” comes first/.test(detail) && (await evaluate(page, "topClicks")) === clicksBefore,
      detail);
    await shot(page, "keymap-conflict.png");

    // Change key moves it, then the map comes back on the new key.
    const withButtons = (await ui(page, "bindy-km__entry")).filter((r) => r.text.includes("Change key"));
    const changeBtn = (await ui(page, "bindy-km__btn"))[withButtons.findIndex((r) => r.text.startsWith("dup"))];
    await clickNode(page, changeBtn);
    await key(page, "q");
    await sleep(500);
    const moved = (await stored()).find((b) => b.id === "b_dup00001");
    const qKey = await mapKey("KeyQ");
    check("Change key in the map rebinds it and reopens the map on the new key",
      moved?.hotkey.code === "KeyQ" && (await mapOpen()) && qKey?.classes.includes("bindy-km__key--selected") && /dup/.test(qKey.text) && !(await mapKey("KeyX")).classes.includes("bindy-km__key--conflict"),
      `${moved?.hotkey.code} ${qKey?.text}`);

    await key(page, "Escape");
    await key(page, "x");
    check("Escape closes the map; keys reach the page again", !(await mapOpen()) && (await evaluate(page, "topClicks")) === clicksBefore + 1);
    await evaluate(ext2, `chrome.runtime.sendMessage({ type: "bindy-store", op: "delete", id: "b_dup00001" })`);

    // Binding a key the browser uses warns first.
    await palette("copy url", "Tab");
    await key(page, "l", 4); // meta+l
    const warning = (await ui(page, "bindy-directions"))[0]?.text || "";
    await key(page, "Escape");
    check("binding a browser shortcut warns first", /meta\+l\] is the browser's “Focus the address bar”/.test(warning), warning);

    // Auto click fires once when the element appears, despite later churn.
    const auto = await open(`http://${AUTO_SCOPE}`);
    await sleep(2500);
    check("auto click clicks a late element exactly once", (await evaluate(auto, "adClicks")) === 1, `${await evaluate(auto, "adClicks")} clicks`);

    // Strict CSP: is the bar still styled inside its shadow root?
    const csp = await open(CSP_PAGE);
    await sleep(500);
    await send("DOM.enable", {}, csp);
    await send("CSS.enable", {}, csp);
    const { root } = await send("DOM.getDocument", { depth: -1, pierce: true }, csp);
    const cls = (n) => { const a = n.attributes || []; const i = a.indexOf("class"); return i === -1 ? "" : a[i + 1]; };
    const find = (n, pred) => { if (pred(n)) return n; for (const c of [...(n.children || []), ...(n.shadowRoots || [])]) { const r = find(c, pred); if (r) return r; } return null; };
    const barNode = find(root, (n) => cls(n).split(" ").includes("bindy-bar"));
    let position = "no bar";
    if (barNode) {
      const { computedStyle } = await send("CSS.getComputedStyleForNode", { nodeId: barNode.nodeId }, csp);
      position = computedStyle.find((p) => p.name === "position").value;
    }
    await shot(csp, "csp.png");
    check("bar is styled on a page whose CSP forbids inline styles", position === "fixed", `bar position: ${position}`);

    // The options page renders the seeded scopes and their bindings.
    const opts = await open(`chrome-extension://${EXT_ID}/settings.html`);
    await sleep(400);
    const view = await evaluate(opts, `(async () => {
      const scopes = [...document.querySelectorAll('#scope-list > *')].map(e => e.textContent.trim());
      [...document.querySelectorAll('#scope-list > *')].find(e => e.textContent.startsWith('${new URL(TOP).host}/'))?.click();
      await new Promise(r => setTimeout(r, 200));
      return { scopes, text: document.querySelector('.content')?.textContent || '' };
    })()`);
    await shot(opts, "settings.png");
    await evaluate(opts, `(async () => {
      [...document.querySelectorAll('#scope-list > *')].find(e => e.textContent.startsWith('All pages')).click();
      await new Promise(r => setTimeout(r, 100));
      [...document.querySelectorAll('.binding-row')].find(r => r.textContent.includes('off')).click();
    })()`);
    await sleep(200);
    const panel = await evaluate(opts, `({ dimmed: !!document.querySelector('.binding-row--disabled.binding-row--active'), enabled: document.querySelector('#edit-panel input[type=checkbox]')?.checked })`);
    await shot(opts, "settings-edit.png");
    check("settings shows a turned-off binding as off", panel.dimmed && panel.enabled === false, JSON.stringify(panel));

    // Import an export through the settings page.
    const backup = path.join(outDir, "bindy-export.json");
    fs.writeFileSync(backup, JSON.stringify({ bindy: "export", bindings: { b_imp00001: seed("b_imp00001", "imported", "KeyH", "h", { type: "hint" }, { mods: ["alt"], scope: "imported.test/" }) } }));
    await send("DOM.enable", {}, opts);
    const { root: optsRoot } = await send("DOM.getDocument", {}, opts);
    const { nodeId: fileNode } = await send("DOM.querySelector", { nodeId: optsRoot.nodeId, selector: "#import-file" }, opts);
    await send("DOM.setFileInputFiles", { nodeId: fileNode, files: [backup] }, opts);
    await sleep(600);
    const imported = await evaluate(opts, `(async () => ({ status: document.getElementById('backup-status').textContent,
      b: Object.values((await chrome.storage.local.get('bindings')).bindings).find(b => b.name === 'imported') || null,
      scopes: [...document.querySelectorAll('#scope-list > *')].map(e => e.textContent.trim()) }))()`);
    check("Import adds bindings from an export", /Imported 1 binding/.test(imported.status) && imported.b?.id !== "b_imp00001" && imported.scopes.some((x) => x.startsWith("imported.test/")),
      `${imported.status} · ${imported.b?.id}`);
    check("settings page lists scopes and bindings", view.scopes.length === 4 && /kiddy/.test(view.text), JSON.stringify(view.scopes));
  }
} catch (err) {
  check("harness ran to completion", false, err.stack);
} finally {
  const errors = events.filter((e) => e.method === "Runtime.exceptionThrown")
    .map((e) => e.params.exceptionDetails.exception?.description?.split("\n")[0] || e.params.exceptionDetails.text);
  check("no uncaught errors in any page or extension script", errors.length === 0, errors.join(" | "));

  chrome.kill();
  childSrv.close(); topSrv.close(); cspSrv.close(); autoSrv.close(); secondSrv.close();
  ws.close();
  await sleep(300);
  fs.rmSync(udd, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed · screenshots in ${outDir}`);
  process.exit(failed ? 1 : 0);
}
