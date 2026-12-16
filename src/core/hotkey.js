// Hotkeys are stored as { code, mods, key }:
//   code  the physical key (KeyboardEvent.code, e.g. "KeyK"), so a binding
//         keeps working whatever the layout or modifiers do to the character
//   mods  a subset of MOD_ORDER, always in that order
//   key   a readable label for the bar and settings ("k", "enter")
// If the browser reports no code for a key, code is null and the hotkey
// matches on the typed character instead.

export const MOD_ORDER = ["ctrl", "meta", "alt", "shift"];
export const MODIFIER_KEYS = ["Control", "Meta", "Alt", "Shift", "AltGraph", "CapsLock", "Fn", "FnLock", "Hyper", "Super", "Symbol", "SymbolLock", "OS"];

// US-layout characters for each code, unshifted and shifted. Used for labels
// and for emulating keys.
const PRINTABLE = {
  Backquote: ["`", "~"], Minus: ["-", "_"], Equal: ["=", "+"],
  BracketLeft: ["[", "{"], BracketRight: ["]", "}"], Backslash: ["\\", "|"],
  Semicolon: [";", ":"], Quote: ["'", '"'], Comma: [",", "<"], Period: [".", ">"], Slash: ["/", "?"],
  Digit1: ["1", "!"], Digit2: ["2", "@"], Digit3: ["3", "#"], Digit4: ["4", "$"], Digit5: ["5", "%"],
  Digit6: ["6", "^"], Digit7: ["7", "&"], Digit8: ["8", "*"], Digit9: ["9", "("], Digit0: ["0", ")"],
};
for (let c = 97; c <= 122; c++) {
  const ch = String.fromCharCode(c);
  PRINTABLE[`Key${ch.toUpperCase()}`] = [ch, ch.toUpperCase()];
}

// Labels for non-printing keys, by code.
const NAMED = {
  Space: "space", Enter: "enter", NumpadEnter: "enter", Escape: "escape", Tab: "tab",
  Backspace: "backspace", Delete: "delete", Insert: "insert", Home: "home", End: "end",
  PageUp: "pageup", PageDown: "pagedown", ArrowUp: "arrowup", ArrowDown: "arrowdown",
  ArrowLeft: "arrowleft", ArrowRight: "arrowright",
};
for (let i = 1; i <= 24; i++) NAMED[`F${i}`] = `f${i}`;

export function isModifierKey(key) {
  return MODIFIER_KEYS.includes(key);
}

export function isPlainEscape(e) {
  return e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
}

export function eventMods(e) {
  const mods = [];
  if (e.ctrlKey) mods.push("ctrl");
  if (e.metaKey) mods.push("meta");
  if (e.altKey) mods.push("alt");
  if (e.shiftKey) mods.push("shift");
  return mods;
}

// The label for a code, or null if it isn't one we know.
export function labelForCode(code) {
  if (!code) return null;
  if (PRINTABLE[code]) return PRINTABLE[code][0];
  if (NAMED[code]) return NAMED[code];
  return null;
}

// The code of the key that types `ch` on a US layout ("t" → "KeyT").
export function codeForChar(ch) {
  return Object.keys(PRINTABLE).find((code) => PRINTABLE[code][0] === ch) || null;
}

// A hotkey from a keyboard event.
export function hotkeyFromEvent(e) {
  const mods = eventMods(e);
  const typed = typeof e.key === "string" ? e.key : "";
  // Unmodified single characters are labelled as typed, so a French AZERTY
  // user sees "a" for the key that sends "a". Anything Option or Shift may
  // have altered is labelled by its physical key instead.
  let key;
  if (typed.length === 1 && typed !== " " && !e.altKey && !e.shiftKey) key = typed.toLowerCase();
  else key = labelForCode(e.code) || (typed === " " ? "space" : typed.toLowerCase()) || "?";
  return { code: e.code || null, mods, key };
}

// A stable string for comparing hotkeys: "ctrl+alt+KeyK", or "ctrl+key:é"
// for hotkeys without a code.
export function hotkeyId(h) {
  const main = h.code ? h.code : `key:${h.key}`;
  return [...h.mods, main].join("+");
}

// Both ids an event could match: by code and by typed character.
export function eventIds(e) {
  const mods = eventMods(e);
  const ids = [];
  if (e.code) ids.push([...mods, e.code].join("+"));
  if (typeof e.key === "string" && e.key) ids.push([...mods, `key:${e.key.toLowerCase()}`].join("+"));
  return ids;
}

export function hotkeyMatches(h, e) {
  return eventIds(e).includes(hotkeyId(h));
}

// "ctrl+alt+k", for display.
export function formatHotkey(h) {
  return [...h.mods, h.key].join("+");
}

export function sameHotkey(a, b) {
  return hotkeyId(a) === hotkeyId(b);
}

export function hasMainModifier(h) {
  return h.mods.includes("ctrl") || h.mods.includes("meta");
}

// The KeyboardEvent fields that reproduce a hotkey, for emulation.
export function eventInitForHotkey(h) {
  const shifted = h.mods.includes("shift") && h.code && PRINTABLE[h.code];
  const named = h.code && NAMED[h.code];
  let key = h.key;
  if (shifted) key = PRINTABLE[h.code][1];
  else if (named) key = { space: " ", escape: "Escape", enter: "Enter", tab: "Tab", backspace: "Backspace", delete: "Delete", insert: "Insert", home: "Home", end: "End", pageup: "PageUp", pagedown: "PageDown", arrowup: "ArrowUp", arrowdown: "ArrowDown", arrowleft: "ArrowLeft", arrowright: "ArrowRight" }[named] || named.toUpperCase();
  return {
    key,
    code: h.code || "",
    ctrlKey: h.mods.includes("ctrl"),
    metaKey: h.mods.includes("meta"),
    altKey: h.mods.includes("alt"),
    shiftKey: h.mods.includes("shift"),
  };
}

export function isValidHotkey(h) {
  if (!h || typeof h !== "object") return false;
  if (h.code !== null && (typeof h.code !== "string" || !h.code)) return false;
  if (typeof h.key !== "string" || !h.key) return false;
  if (!Array.isArray(h.mods)) return false;
  const canonical = MOD_ORDER.filter((m) => h.mods.includes(m));
  return canonical.length === h.mods.length && canonical.every((m, i) => h.mods[i] === m);
}
