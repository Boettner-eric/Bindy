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
<script>addEventListener('message', e => { if (e.source !== window) parent.postMessage({childSaw: e.data}, '*'); });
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
const VK = { Escape: ["Escape", 27], Enter: ["Enter", 13] };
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
async function shot(s, name) {
  const { data } = await send("Page.captureScreenshot", { format: "png" }, s);
  fs.writeFileSync(path.join(outDir, name), Buffer.from(data, "base64"));
}

try {
  // Seed v1 bindings, as an existing user has them before updating. The
  // install already wrote an empty v2 store, so clear it to force migration.
  const ext = await open(`chrome-extension://${EXT_ID}/settings.html`);
  await evaluate(ext, `chrome.storage.local.remove(["schemaVersion", "bindingsV2", "defaultsV2"]).then(() => chrome.storage.local.set({ bindings: { "/": [
    { hotkey: "x", type: "click", selector: "#tb", name: "top", mode: "pinned" },
    { hotkey: "y", type: "click", selector: "#ib", iframe: "#f", name: "child", mode: "pinned" },
    { hotkey: "alt+˚", type: "click", selector: "#tb", name: "opt", mode: "background" },
    { hotkey: "d", type: "hint", name: "dup1", mode: "pinned" },
    { hotkey: "d", type: "hint", name: "dup2", mode: "pinned" } ],
    "${AUTO_SCOPE}": [{ hotkey: "a", type: "autoClick", selector: "#ad", autoActive: true, name: "skip ad", mode: "pinned" }] } }))`);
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

  // v1 stored macOS Option+K as "alt+˚"; it now matches the physical key.
  await send("Input.dispatchKeyEvent", { type: "rawKeyDown", key: "˚", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 1 }, page);
  await send("Input.dispatchKeyEvent", { type: "keyUp", key: "˚", code: "KeyK", windowsVirtualKeyCode: 75, modifiers: 1 }, page);
  await sleep(300);
  check("migrated Option-key binding fires on the physical key", (await evaluate(page, "topClicks")) === 2);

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

    // Focus: ctrl+f focuses the bar inside the shadow root; Escape returns focus to the input.
    const ti = await evaluate(page, `(() => { const r = document.getElementById('ti').getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; })()`);
    await click(page, ti.x, ti.y);
    const inputFocused = await evaluate(page, `document.activeElement.id`);
    await key(page, "f", 2);
    const barFocused = await evaluate(page, `document.activeElement.tagName`);
    await key(page, "Escape");
    const back = await evaluate(page, `document.activeElement.id`);
    check("ctrl+f focuses the bar, Escape returns focus to the input", inputFocused === "ti" && barFocused === "BINDY-UI" && back === "ti", `${inputFocused} -> ${barFocused} -> ${back}`);

    // Settings open through the service worker.
    await key(page, "s", 2);
    await shot(page, "settings-modal.png");
    await key(page, "j"); await key(page, "j"); await key(page, "Enter");
    await sleep(800);
    const { targetInfos } = await send("Target.getTargets");
    const settingsTabs = targetInfos.filter((t) => t.type === "page" && t.url.endsWith("/settings.html")).length;
    check("ctrl+s → Open settings page opens the options page", settingsTabs === 1, `${settingsTabs} settings tabs`);
    check("focus returns to the input after the modal closes", (await evaluate(page, "document.activeElement.id")) === "ti");

    // Bind flow across the frame boundary: ctrl+b, Click element, pick in iframe, name, key, scope, mode.
    await blankTop();
    await key(page, "b", 2);
    await shot(page, "bind-modal.png");
    await key(page, "Enter");
    await click(page, frameRect.x + 50, frameRect.y + 20); // the iframe's button
    await sleep(500);
    await send("Input.insertText", { text: "kid" }, page);
    await key(page, "Enter");
    await key(page, "z");
    await key(page, "Enter"); // scope: this page
    await key(page, "Enter"); // mode: pinned
    await sleep(500);
    const ext2 = await open(`chrome-extension://${EXT_ID}/settings.html`);
    const store = await evaluate(ext2, `chrome.storage.local.get(null)`);
    const v2 = Object.values(store.bindingsV2 || {});
    const saved = v2.find((b) => b.hotkey.key === "z") || null;
    check("binding picked inside the iframe is saved with its iframe selector", saved?.action.iframe === "#f" && saved?.action.selector === "#ib" && saved?.name === "kid" && saved?.hotkey.code === "KeyZ", JSON.stringify(saved));
    const dup2 = v2.find((b) => b.name === "dup2");
    check("v1 bindings were migrated once, with the backup kept", store.schemaVersion === 2 && v2.length === 7 && store.bindings["/"].length === 5 && dup2?.enabled === false && !!dup2?.problem,
      `schema ${store.schemaVersion}, ${v2.length} v2, ${store.bindings?.["/"]?.length} v1, dup2 ${JSON.stringify(dup2)}`);

    // The worker applies writes one at a time: none of these may be lost.
    const results = await evaluate(ext2, `Promise.all(Array.from({ length: 12 }, (_, i) => chrome.runtime.sendMessage({ type: "bindy-store", op: "put", binding: {
      id: "b_burst" + i, name: "burst" + i, hotkey: { code: "Digit" + (i % 10), mods: ["alt"], key: String(i % 10) }, trigger: "direct", show: "layer",
      scope: "burst.test/", action: { type: "hint" }, enabled: true } })))`);
    const burst = Object.keys((await evaluate(ext2, `chrome.storage.local.get("bindingsV2")`)).bindingsV2).filter((id) => id.startsWith("b_burst")).length;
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

    // Edit flow: ctrl+e, pick "kid" (4th: d, x, y, z), Edit name, rename.
    await key(page, "e", 2);
    await key(page, "j"); await key(page, "j"); await key(page, "j");
    await shot(page, "edit-modal.png");
    await key(page, "Enter");
    await key(page, "Enter"); // Edit name
    await sleep(200);
    await send("Input.insertText", { text: "kidd" }, page);
    await key(page, "y"); // bound to the child button: must type, not click
    await key(page, "Enter");
    await sleep(500);
    const renamed = Object.values((await evaluate(ext2, `chrome.storage.local.get("bindingsV2")`)).bindingsV2).find((b) => b.hotkey.key === "z");
    check("ctrl+e renames a binding through the wizard", renamed?.name === "kiddy" && renamed?.id === saved?.id, renamed?.name);
    check("a bound key typed into the wizard types instead of firing", (await evaluate(page, "childClicks")) === c0 + 1);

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
      [...document.querySelectorAll('.binding-row')].find(r => r.textContent.includes('dup2')).click();
    })()`);
    await sleep(200);
    const panel = await evaluate(opts, `({ problem: document.querySelector('.problem-note')?.textContent || '', enabled: document.querySelector('#edit-panel input[type=checkbox]')?.checked })`);
    await shot(opts, "settings-edit.png");
    // Import a dump of an old install's storage through the settings page.
    const backup = path.join(outDir, "bindy-old.json");
    fs.writeFileSync(backup, JSON.stringify({ bindings: { "imported.test/": [{ hotkey: "alt+˙", type: "hint", name: "from old", mode: "pinned" }] }, theme: "Nord" }));
    await send("DOM.enable", {}, opts);
    const { root: optsRoot } = await send("DOM.getDocument", {}, opts);
    const { nodeId: fileNode } = await send("DOM.querySelector", { nodeId: optsRoot.nodeId, selector: "#import-file" }, opts);
    await send("DOM.setFileInputFiles", { nodeId: fileNode, files: [backup] }, opts);
    await sleep(600);
    const imported = await evaluate(opts, `(async () => ({ status: document.getElementById('backup-status').textContent,
      b: Object.values((await chrome.storage.local.get('bindingsV2')).bindingsV2).find(b => b.name === 'from old') || null,
      scopes: [...document.querySelectorAll('#scope-list > *')].map(e => e.textContent.trim()) }))()`);
    check("Import reads an old install's dump", /Imported 1 binding/.test(imported.status) && imported.b?.hotkey.code === "KeyH" && imported.scopes.some((x) => x.startsWith("imported.test/")),
      `${imported.status} · ${JSON.stringify(imported.b?.hotkey)}`);
    check("settings shows why a migrated binding was turned off", /Same hotkey as "dup1"/.test(panel.problem) && panel.enabled === false, JSON.stringify(panel));
    check("settings page lists scopes and bindings", view.scopes.length === 4 && /kiddy/.test(view.text), JSON.stringify(view.scopes));
  }
} catch (err) {
  check("harness ran to completion", false, err.stack);
} finally {
  const errors = events.filter((e) => e.method === "Runtime.exceptionThrown")
    .map((e) => e.params.exceptionDetails.exception?.description?.split("\n")[0] || e.params.exceptionDetails.text);
  check("no uncaught errors in any page or extension script", errors.length === 0, errors.join(" | "));

  chrome.kill();
  childSrv.close(); topSrv.close(); cspSrv.close(); autoSrv.close();
  ws.close();
  await sleep(300);
  fs.rmSync(udd, { recursive: true, force: true });
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} passed · screenshots in ${outDir}`);
  process.exit(failed ? 1 : 0);
}
