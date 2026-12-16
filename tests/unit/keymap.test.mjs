import { test } from "node:test";
import assert from "node:assert/strict";
import { browserKeys, parseKeySpec, platformOf } from "../../src/core/browser-keys.js";
import { DEFAULT_BINDINGS } from "../../src/core/defaults.js";
import { hotkeyId } from "../../src/core/hotkey.js";
import { browserClash, buildKeyMap, clashesOf, slotKey } from "../../src/core/keymap.js";

const hk = parseKeySpec;
const mac = browserKeys("mac");
let n = 0;
const bind = (name, spec, extra = {}) => ({
  id: `b_test${++n}`, name, hotkey: hk(spec), trigger: "direct", show: "always", scope: "/",
  action: { type: "click", selector: "#x" }, enabled: true, created: n, ...extra,
});
const slot = (slots, layer, spec) => slots.get(slotKey(layer, hk(spec)));
const statuses = (s) => s.entries.map((e) => [e.name, e.status]);

test("the browser key tables parse to real keys", () => {
  for (const platform of ["mac", "other"]) {
    const keys = browserKeys(platform);
    for (const k of keys) assert.ok(/^[A-Z]/.test(k.hotkey.code || "") && k.hotkey.key, `${platform}: ${k.name}`);
    const ids = keys.map((k) => `${k.kind} ${hotkeyId(k.hotkey)}`);
    assert.equal(new Set(ids).size, ids.length, `${platform}: a key listed twice`);
  }
  assert.deepEqual(hk("meta+shift+t"), { code: "KeyT", mods: ["meta", "shift"], key: "t" });
  assert.deepEqual(hk("shift+ctrl+]"), { code: "BracketRight", mods: ["ctrl", "shift"], key: "]" });
  assert.equal(platformOf({ platform: "MacIntel" }), "mac");
  assert.equal(platformOf({ userAgentData: { platform: "Windows" }, platform: "Win32" }), "other");
});

test("a key shows what runs and what it takes over", () => {
  const slots = buildKeyMap({ bindings: [bind("refresh feed", "meta+r"), ...DEFAULT_BINDINGS], browser: mac });
  const r = slot(slots, "direct", "meta+r");
  assert.deepEqual(statuses(r), [["refresh feed", "runs"], ["Reload", "overridden"]]);
  assert.equal(r.clash, "takeover");
  assert.deepEqual(statuses(slot(slots, "direct", "meta+l")), [["Focus the address bar", "runs"]]);
  assert.equal(slot(slots, "direct", "meta+l").clash, null);
});

test("on a Mac the leader takes over ctrl+f in text fields; in the layer it closes it", () => {
  const slots = buildKeyMap({ bindings: DEFAULT_BINDINGS, browser: mac });
  assert.deepEqual(statuses(slot(slots, "direct", "ctrl+f")), [["Open the leader layer", "runs"], ["Forward a character", "overridden"]]);
  assert.equal(slot(slots, "leader", "ctrl+f").entries[0].name, "Close the layer");
  assert.equal(slot(slots, "leader", "Escape").entries[0].name, "Close the layer");
  assert.equal(slot(slots, "leader", "b").entries[0].name, "Bind a new shortcut");
  assert.equal(slot(slots, "leader", "k").entries[0].name, "Command palette");
  // Elsewhere ctrl+f is the browser's find.
  const other = buildKeyMap({ bindings: DEFAULT_BINDINGS, browser: browserKeys("other") });
  assert.deepEqual(statuses(slot(other, "direct", "ctrl+f")), [["Open the leader layer", "runs"], ["Find in page", "overridden"]]);
});

test("bindings that never run are conflicts", () => {
  const older = bind("older", "x");
  const newer = bind("newer", "x");
  let slots = buildKeyMap({ bindings: [newer, older], browser: mac });
  assert.deepEqual(statuses(slot(slots, "direct", "x")), [["older", "runs"], ["newer", "shadowed"]]);
  assert.equal(slot(slots, "direct", "x").clash, "conflict");
  // The most specific scope wins; the user's beat Bindy's.
  slots = buildKeyMap({ bindings: [older, bind("on this site", "x", { scope: "example.com/" })], browser: mac });
  assert.equal(slot(slots, "direct", "x").entries[0].name, "on this site");
  slots = buildKeyMap({ bindings: [...DEFAULT_BINDINGS, bind("my b", "b", { trigger: "leader" })], browser: mac });
  assert.deepEqual(statuses(slot(slots, "leader", "b")), [["my b", "runs"], ["Bind a new shortcut", "shadowed"]]);
  // A key the browser keeps never reaches the page.
  slots = buildKeyMap({ bindings: [bind("my new tab", "meta+t")], browser: mac });
  assert.deepEqual(statuses(slot(slots, "direct", "meta+t")), [["New tab", "runs"], ["my new tab", "blocked"]]);
  // Nor does a binding on the leader key.
  slots = buildKeyMap({ bindings: [bind("find", "ctrl+f"), ...DEFAULT_BINDINGS], browser: mac });
  assert.deepEqual(statuses(slot(slots, "direct", "ctrl+f")).slice(0, 2), [["Open the leader layer", "runs"], ["find", "shadowed"]]);
  assert.equal(clashesOf(slots)[0].clash, "conflict", "conflicts come first");
});

test("in the layer, leader bindings come first and direct ones stand in", () => {
  const slots = buildKeyMap({ bindings: [bind("direct x", "x"), bind("leader x", "x", { trigger: "leader" }), bind("direct y", "y")], browser: mac });
  assert.deepEqual(statuses(slot(slots, "leader", "x")), [["leader x", "runs"]], "a direct key under a leader one isn't a clash");
  assert.deepEqual(statuses(slot(slots, "leader", "y")), [["direct y", "runs"]]);
  assert.deepEqual(statuses(slot(slots, "direct", "x")), [["direct x", "runs"]]);
  // Bindy takes every key in the layer, except the ones the browser keeps.
  assert.equal(slot(slots, "leader", "meta+r"), undefined);
  assert.deepEqual(statuses(slot(slots, "leader", "meta+t")), [["New tab", "runs"]]);
});

test("a site key passes the key on, so the browser's use may still run", () => {
  const slots = buildKeyMap({ bindings: [bind("site find", "meta+f", { action: { type: "hint" } })], browser: mac });
  const s = slot(slots, "direct", "meta+f");
  assert.deepEqual(s.entries.map((e) => [e.kind, e.status]), [["site", "runs"], ["browser", ""]]);
  assert.equal(s.clash, null);
});

test("binding a key warns about the browser's", () => {
  assert.equal(browserClash(hk("meta+l"), "direct", mac)?.name, "Focus the address bar");
  assert.equal(browserClash(hk("meta+l"), "leader", mac), null, "the layer takes every key");
  assert.equal(browserClash(hk("meta+t"), "leader", mac)?.reserved, true);
  assert.equal(browserClash(hk("meta+ArrowLeft"), "direct", mac)?.kind, "browser", "the browser's use is named before text editing");
  assert.equal(browserClash(hk("ctrl+c"), "direct", browserKeys("other"))?.name, "Copy");
  assert.equal(browserClash(hk("alt+p"), "direct", mac), null);
});
