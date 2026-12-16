import { test } from "node:test";
import assert from "node:assert/strict";
import { eventIds, eventInitForHotkey, formatHotkey, hotkeyFromEvent, hotkeyId, hotkeyMatches, isValidHotkey, parseHotkeyString } from "../../src/core/hotkey.js";

const ev = (key, code, mods = {}) => ({ key, code, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta, altKey: !!mods.alt, shiftKey: !!mods.shift });

test("v1 strings map to physical keys", () => {
  const cases = {
    "ctrl+b": ["KeyB", ["ctrl"], "b"],
    "alt+˚": ["KeyK", ["alt"], "k"], // macOS Option+K
    "shift++": ["Equal", ["shift"], "="],
    "shift+!": ["Digit1", ["shift"], "1"],
    "shift+meta+/": ["Slash", ["meta", "shift"], "/"], // v1 settings wrote modifiers in another order
    " ": ["Space", [], "space"],
    arrowup: ["ArrowUp", [], "arrowup"],
    escape: ["Escape", [], "escape"],
    f5: ["F5", [], "f5"],
    "ctrl+é": [null, ["ctrl"], "é"],
  };
  for (const [str, [code, mods, key]] of Object.entries(cases)) {
    assert.deepEqual(parseHotkeyString(str), { code, mods, key }, str);
  }
});

test("Option and Shift don't change what a hotkey matches", () => {
  const h = parseHotkeyString("alt+k");
  assert.ok(hotkeyMatches(h, ev("˚", "KeyK", { alt: true })));
  assert.ok(!hotkeyMatches(h, ev("k", "KeyK")));
  const s = hotkeyFromEvent(ev("?", "Slash", { shift: true }));
  assert.deepEqual(s, { code: "Slash", mods: ["shift"], key: "/" });
  assert.ok(hotkeyMatches(s, ev("?", "Slash", { shift: true })));
});

test("labels follow the typed character for plain keys", () => {
  // AZERTY: the key in the QWERTY "Q" position types "a".
  assert.deepEqual(hotkeyFromEvent(ev("a", "KeyQ")), { code: "KeyQ", mods: [], key: "a" });
  assert.equal(formatHotkey(hotkeyFromEvent(ev("˚", "KeyK", { ctrl: true, alt: true }))), "ctrl+alt+k");
  assert.equal(formatHotkey(hotkeyFromEvent(ev("Escape", "Escape"))), "escape");
});

test("hotkeys without a code match on the typed character", () => {
  const h = { code: null, mods: ["ctrl"], key: "é" };
  assert.equal(hotkeyId(h), "ctrl+key:é");
  assert.ok(hotkeyMatches(h, ev("é", "Digit2", { ctrl: true })));
  assert.deepEqual(eventIds(ev("é", "Digit2", { ctrl: true })), ["ctrl+Digit2", "ctrl+key:é"]);
});

test("emulated events reproduce the key", () => {
  assert.deepEqual(eventInitForHotkey(parseHotkeyString("shift+1")), { key: "!", code: "Digit1", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true });
  assert.equal(eventInitForHotkey(parseHotkeyString("arrowdown")).key, "ArrowDown");
  assert.equal(eventInitForHotkey(parseHotkeyString("j")).key, "j");
});

test("validation requires canonical modifier order", () => {
  assert.ok(isValidHotkey({ code: "KeyK", mods: ["ctrl", "shift"], key: "k" }));
  assert.ok(!isValidHotkey({ code: "KeyK", mods: ["shift", "ctrl"], key: "k" }));
  assert.ok(!isValidHotkey({ code: "KeyK", mods: ["hyper"], key: "k" }));
  assert.ok(!isValidHotkey({ code: "", mods: [], key: "k" }));
});
