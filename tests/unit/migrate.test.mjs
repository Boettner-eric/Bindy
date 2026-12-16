import { test } from "node:test";
import assert from "node:assert/strict";
import { migrateV1 } from "../../src/core/migrate.js";
import { bindingError } from "../../src/core/schema.js";

const v1 = {
  "/": [
    { hotkey: "ctrl+k", type: "toggleBindingMode", builtin: true, mode: "focused" },
    { hotkey: "j", type: "scroll", dy: 300, name: "down", mode: "background" },
  ],
  "www.youtube.com/watch": [
    { hotkey: "s", type: "click", selector: "#skip", name: "skip", mode: "pinned" },
    { hotkey: "s", type: "click", selector: "#skip2", name: "skip again", mode: "pinned" },
    { hotkey: "alt+˚", type: "toggle", selector: "#a", selectorAlt: "#b", selectorAltIframe: "#f", name: "tog", mode: "focused" },
    { hotkey: "t", type: "toggle", selector: "#a", name: "half toggle" },
    { hotkey: "a", type: "autoClick", selector: "#ad", autoActive: true, name: "auto" },
    { hotkey: "e", type: "emulate", emulateKey: "shift+?", name: "help" },
    { hotkey: "x", type: "scroll", name: "broken by a type change" },
    { hotkey: "ctrl+é", type: "hint", name: "accent" },
  ],
};

test("every v1 binding becomes a valid v2 binding", () => {
  const { bindingsV2, defaultsV2, report } = migrateV1(v1, 1000);
  const list = Object.values(bindingsV2);
  assert.equal(list.length, 9);
  for (const b of list) assert.equal(bindingError(b), null, `${b.name}: ${bindingError(b)}`);
  assert.equal(report.migrated, 9);

  const by = (name) => list.find((b) => b.name === name);
  assert.deepEqual(defaultsV2, { toggleBindingMode: { hotkey: { code: "KeyK", mods: ["ctrl"], key: "k" }, trigger: "leader", show: "layer" } });
  assert.deepEqual(by("down").action, { type: "scroll", dy: 300 });
  assert.equal(by("down").scope, "/");
  assert.deepEqual([by("down").trigger, by("down").show], ["direct", "layer"]);
  assert.deepEqual(by("skip").action, { type: "click", selector: "#skip" });
  assert.deepEqual([by("skip").trigger, by("skip").show], ["direct", "always"]);
  assert.deepEqual(by("tog").hotkey, { code: "KeyK", mods: ["alt"], key: "k" });
  assert.deepEqual(by("tog").action, { type: "toggle", selector: "#a", selectorAlt: "#b", selectorAltIframe: "#f" });
  assert.equal(by("half toggle").action.type, "click");
  assert.deepEqual(by("auto").action, { type: "autoClick", selector: "#ad", active: true });
  assert.deepEqual(by("help").action.hotkey, { code: "Slash", mods: ["shift"], key: "/" });
});

test("duplicates, broken types and unmappable keys are kept but flagged", () => {
  const { bindingsV2, report } = migrateV1(v1, 1000);
  const by = (name) => Object.values(bindingsV2).find((b) => b.name === name);
  assert.equal(by("skip").enabled, true);
  assert.equal(by("skip again").enabled, false);
  assert.match(by("skip again").problem, /Same hotkey as "skip"/);
  assert.equal(by("broken by a type change").enabled, false);
  assert.deepEqual(by("broken by a type change").action, { type: "hint" });
  assert.match(by("accent").problem, /Press its hotkey again/);
  assert.equal(by("accent").enabled, true);
  assert.equal(report.disabled, 2);
  assert.equal(report.needsKey, 1);
});

test("order is kept and ids are unique", () => {
  const { bindingsV2 } = migrateV1(v1, 1000);
  const list = Object.values(bindingsV2).sort((a, b) => a.created - b.created);
  assert.deepEqual(list.map((b) => b.name).slice(0, 3), ["down", "skip", "skip again"]);
  assert.equal(new Set(list.map((b) => b.id)).size, list.length);
});

test("empty or junk input migrates to nothing", () => {
  assert.deepEqual(migrateV1(undefined).bindingsV2, {});
  assert.deepEqual(migrateV1({ "/": "nope", x: [null, 3] }).bindingsV2, {});
});
