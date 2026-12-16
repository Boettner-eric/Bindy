import { test } from "node:test";
import assert from "node:assert/strict";
import { eventIds, eventInitForHotkey, formatHotkey, hotkeyFromEvent, hotkeyId, hotkeyMatches, isValidHotkey } from "../../src/core/hotkey.js";

const ev = (key, code, mods = {}) => ({ key, code, ctrlKey: !!mods.ctrl, metaKey: !!mods.meta, altKey: !!mods.alt, shiftKey: !!mods.shift });
const hk = (code, mods, key) => ({ code, mods, key });

test("Option and Shift don't change what a hotkey matches", () => {
  const altK = hotkeyFromEvent(ev("˚", "KeyK", { alt: true })); // macOS Option+K types ˚
  assert.deepEqual(altK, hk("KeyK", ["alt"], "k"));
  assert.ok(hotkeyMatches(altK, ev("˚", "KeyK", { alt: true })));
  assert.ok(!hotkeyMatches(altK, ev("k", "KeyK")));
  const s = hotkeyFromEvent(ev("?", "Slash", { shift: true }));
  assert.deepEqual(s, hk("Slash", ["shift"], "/"));
  assert.ok(hotkeyMatches(s, ev("?", "Slash", { shift: true })));
});

test("labels follow the typed character for plain keys", () => {
  // AZERTY: the key in the QWERTY "Q" position types "a".
  assert.deepEqual(hotkeyFromEvent(ev("a", "KeyQ")), hk("KeyQ", [], "a"));
  assert.equal(formatHotkey(hotkeyFromEvent(ev("˚", "KeyK", { ctrl: true, alt: true }))), "ctrl+alt+k");
  assert.equal(formatHotkey(hotkeyFromEvent(ev("Escape", "Escape"))), "escape");
  assert.equal(formatHotkey(hotkeyFromEvent(ev(" ", "Space", { shift: true }))), "shift+space");
});

test("modifiers are always stored in one order", () => {
  assert.deepEqual(hotkeyFromEvent(ev("k", "KeyK", { shift: true, meta: true, ctrl: true })).mods, ["ctrl", "meta", "shift"]);
});

test("keys without a code match on the typed character", () => {
  const h = hotkeyFromEvent(ev("é", "", { ctrl: true }));
  assert.deepEqual(h, hk(null, ["ctrl"], "é"));
  assert.equal(hotkeyId(h), "ctrl+key:é");
  assert.ok(hotkeyMatches(h, ev("é", "Digit2", { ctrl: true })));
  assert.deepEqual(eventIds(ev("é", "Digit2", { ctrl: true })), ["ctrl+Digit2", "ctrl+key:é"]);
});

test("emulated events reproduce the key", () => {
  assert.deepEqual(eventInitForHotkey(hk("Digit1", ["shift"], "1")), { key: "!", code: "Digit1", ctrlKey: false, metaKey: false, altKey: false, shiftKey: true });
  assert.equal(eventInitForHotkey(hk("ArrowDown", [], "arrowdown")).key, "ArrowDown");
  assert.equal(eventInitForHotkey(hk("KeyJ", [], "j")).key, "j");
  assert.equal(eventInitForHotkey(hk("F5", [], "f5")).key, "F5");
});

test("validation requires canonical modifier order", () => {
  assert.ok(isValidHotkey(hk("KeyK", ["ctrl", "shift"], "k")));
  assert.ok(!isValidHotkey(hk("KeyK", ["shift", "ctrl"], "k")));
  assert.ok(!isValidHotkey(hk("KeyK", ["hyper"], "k")));
  assert.ok(!isValidHotkey(hk("", [], "k")));
});
