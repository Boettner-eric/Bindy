// What every key does on one page: Bindy's bindings, the browser's shortcuts,
// and where they clash. The keyboard map draws it; the key handler and the
// clash check use the same ranking, so the map shows what really happens.
//
// Keys live in two layers: "direct" (pressed normally) and "leader" (pressed
// after the leader key). Each key in a layer is a slot:
//   { layer, hotkey, entries, clash }
// Entries come first-to-run first, each with a status:
//   runs        this is what the key does
//   overridden  a browser or text key a binding takes over
//   shadowed    a binding that never runs: another comes first
//   blocked     a binding that never runs: the browser keeps the key
//   ""          a browser key that may still run (a site key passes the key on)
// A slot's clash is "conflict" if a binding never runs, "takeover" if a
// binding takes over a browser, text or site key, or null.

import { commandOf } from "./commands.js";
import { LEADER } from "./defaults.js";
import { hotkeyId } from "./hotkey.js";
import { actionLabel } from "./schema.js";
import { scopeSpecificity } from "./scope.js";

export const LAYERS = ["direct", "leader"];

const ESCAPE = { code: "Escape", mods: [], key: "escape" };

export const isLeaderBinding = (b) => b.action.type === "builtin" && b.action.name === LEADER;

// The order bindings on one key run in: in the layer, leader bindings before
// direct ones; then the user's before Bindy's; then the most specific scope;
// then the oldest. The first one runs.
export function compareBindings(inLayer) {
  return (a, b) =>
    (inLayer ? (b.trigger === "leader") - (a.trigger === "leader") : 0) ||
    !!a.builtin - !!b.builtin ||
    scopeSpecificity(b.scope) - scopeSpecificity(a.scope) ||
    (a.created || 0) - (b.created || 0);
}

export function bindingName(b) {
  if (isLeaderBinding(b)) return "Open the leader layer";
  if (b.builtin) return commandOf(b.action.name)?.label || b.name;
  return b.name || actionLabel(b.action);
}

// `short` is what fits on a key: Bindy's own use their names from the bar.
function bindingEntry(b) {
  const entry = { kind: b.action.type === "hint" ? "site" : b.builtin ? "bindy" : "user", name: bindingName(b), binding: b };
  if (b.builtin) entry.short = b.name;
  return entry;
}

export const slotKey = (layer, hotkey) => `${layer} ${hotkeyId(hotkey)}`;

// bindings: the enabled ones that apply to this page, the user's and Bindy's.
// browser: browserKeys(platform). Returns a Map of slotKey → slot.
export function buildKeyMap({ bindings, browser = [] }) {
  const slots = new Map();
  const add = (layer, hotkey, entry) => {
    const k = slotKey(layer, hotkey);
    if (!slots.has(k)) slots.set(k, { layer, hotkey, entries: [], clash: null });
    slots.get(k).entries.push(entry);
  };

  for (const layer of LAYERS) {
    const inLayer = layer === "leader";
    for (const b of bindings) {
      // The leader opens the layer, and in the layer closes it, before any binding is looked at.
      if (isLeaderBinding(b)) add(layer, b.hotkey, { kind: "bindy", name: inLayer ? "Close the layer" : bindingName(b), short: inLayer ? "close" : "leader", binding: b, first: true });
      else if (b.trigger === "direct" || inLayer) add(layer, b.hotkey, bindingEntry(b));
    }
    if (inLayer) add(layer, ESCAPE, { kind: "bindy", name: "Close the layer", short: "close", first: true });
    // In the layer Bindy takes every key, so only the keys the browser keeps matter.
    for (const k of browser) if (!inLayer || k.reserved) add(layer, k.hotkey, { kind: k.kind, name: k.name, reserved: k.reserved });
  }

  for (const slot of slots.values()) resolve(slot);
  return slots;
}

function resolve(slot) {
  const inLayer = slot.layer === "leader";
  const first = slot.entries.find((e) => e.first);
  const bound = slot.entries.filter((e) => e.binding && !e.first).sort((a, b) => compareBindings(inLayer)(a.binding, b.binding));
  const others = slot.entries.filter((e) => !e.binding && !e.first);
  const reserved = others.find((e) => e.reserved);

  // In the layer, a direct binding only stands in when no leader binding
  // uses the key; the ones it beats are reported in the direct layer.
  let bindings = first ? [first, ...bound] : bound;
  if (inLayer && bound[0]?.binding.trigger === "leader") bindings = bindings.filter((e) => e.first || e.binding.trigger === "leader");
  else if (inLayer && bound.length > 1) bindings = bindings.filter((e) => e.first || e === bound[0]);

  if (reserved) {
    for (const e of bindings) e.status = "blocked";
    for (const e of others) e.status = e === reserved ? "runs" : "";
    slot.entries = [reserved, ...bindings, ...others.filter((e) => e !== reserved)];
  } else if (bindings.length) {
    const [winner, ...rest] = bindings;
    winner.status = "runs";
    for (const e of rest) e.status = "shadowed";
    // A site key lets the key through, so the browser's own use may still run.
    for (const e of others) e.status = winner.kind === "site" ? "" : "overridden";
    slot.entries = [winner, ...rest, ...others];
  } else {
    for (const e of others) e.status = "runs";
    slot.entries = others;
  }

  const lost = slot.entries.some((e) => (e.binding || e.first) && (e.status === "shadowed" || e.status === "blocked"));
  const takes = slot.entries.some((e) => e.status === "overridden");
  slot.clash = lost ? "conflict" : takes ? "takeover" : null;
  return slot;
}

// The slots that clash, conflicts first.
export function clashesOf(slots) {
  return [...slots.values()].filter((s) => s.clash).sort((a, b) => (a.clash === "conflict" ? 0 : 1) - (b.clash === "conflict" ? 0 : 1));
}

// The browser key a new binding would collide with, or null. A direct key
// takes over any browser or text key; a leader key only meets the ones the
// browser keeps, since Bindy takes every other key in the layer.
export function browserClash(hotkey, trigger, browser) {
  const id = hotkeyId(hotkey);
  const hits = browser.filter((k) => hotkeyId(k.hotkey) === id && (trigger === "direct" || k.reserved));
  return hits.find((k) => k.reserved) || hits.find((k) => k.kind === "browser") || hits[0] || null;
}

// "is the browser's “Reload”", to follow a key in a message.
export function browserClashText(k) {
  if (k.reserved) return `is the browser's “${k.name}”, which pages never see`;
  return k.kind === "text" ? `is “${k.name}” in text fields` : `is the browser's “${k.name}”`;
}
