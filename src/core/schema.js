// Storage schema v2: the shape of a binding, and validation for writes.
// See docs/schema-v2.md.

import { isValidHotkey } from "./hotkey.js";

export const SCHEMA_VERSION = 2;

export const TRIGGERS = ["direct", "leader"];
export const SHOWS = ["always", "layer"];

// The four ways a binding can behave, as offered in the UI. "Layer" means
// "while the bar is focused" until the leader key arrives.
export const MODES = [
  { trigger: "direct", show: "always", label: "Pinned", hint: "always shown, always works" },
  { trigger: "direct", show: "layer", label: "Background", hint: "hidden until the bar is focused, always works" },
  { trigger: "leader", show: "layer", label: "Focused", hint: "hidden, works only while the bar is focused" },
  { trigger: "leader", show: "always", label: "Focused, pinned", hint: "always shown, works only while the bar is focused" },
];

export function modeOf(b) {
  return MODES.find((m) => m.trigger === b.trigger && m.show === b.show) || MODES[0];
}

// v1 stored one `mode` string.
export function modeFromV1(mode) {
  if (mode === "pinned") return { trigger: "direct", show: "always" };
  if (mode === "focused") return { trigger: "leader", show: "layer" };
  return { trigger: "direct", show: "layer" };
}

export const BUILTIN_NAMES = [
  "toggleBindingMode",
  "editBinding",
  "focusBar",
  "toggleBarHidden",
  "openSettings",
  "changeTheme",
  "changeLayout",
  "blur",
];

export const ACTION_TYPES = ["click", "toggle", "autoClick", "emulate", "scroll", "hint", "builtin"];

const isStr = (v) => typeof v === "string" && v.length > 0;
const optStr = (v) => v === undefined || v === null || isStr(v);

// Returns an error message, or null if the action is valid.
export function actionError(a) {
  if (!a || typeof a !== "object") return "missing action";
  switch (a.type) {
    case "click":
    case "toggle":
    case "autoClick":
      if (!isStr(a.selector)) return `${a.type} needs an element`;
      if (!optStr(a.iframe) || !optStr(a.selectorAlt) || !optStr(a.selectorAltIframe)) return "bad element fields";
      if (a.type === "toggle" && !isStr(a.selectorAlt)) return "toggle needs a second element";
      if (a.type === "autoClick" && typeof a.active !== "boolean") return "autoClick needs active";
      return null;
    case "emulate":
      return isValidHotkey(a.hotkey) ? null : "emulate needs a key";
    case "scroll":
      if (a.to === "top" || a.to === "bottom") return null;
      return Number.isFinite(a.dy) && a.dy !== 0 ? null : "scroll needs a distance";
    case "hint":
      return null;
    case "builtin":
      return BUILTIN_NAMES.includes(a.name) ? null : "unknown built-in action";
    default:
      return "unknown action type";
  }
}

export function bindingError(b) {
  if (!b || typeof b !== "object") return "missing binding";
  if (typeof b.id !== "string" || !/^b_[a-z0-9]{4,32}$/.test(b.id)) return "bad id";
  if (typeof b.name !== "string") return "missing name";
  if (!isValidHotkey(b.hotkey)) return "bad hotkey";
  if (!TRIGGERS.includes(b.trigger)) return "bad trigger";
  if (!SHOWS.includes(b.show)) return "bad show";
  if (!isStr(b.scope)) return "missing scope";
  if (typeof b.enabled !== "boolean") return "missing enabled";
  return actionError(b.action);
}

const BINDING_KEYS = ["id", "name", "hotkey", "trigger", "show", "scope", "action", "enabled", "created", "problem"];

// Keep only known fields, so nothing stray is persisted.
export function cleanBinding(b) {
  const out = {};
  for (const k of BINDING_KEYS) if (b[k] !== undefined) out[k] = b[k];
  if (!out.problem) delete out.problem;
  return out;
}

export function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  return "b_" + [...bytes].map((x) => x.toString(36).padStart(2, "0")).join("").slice(0, 12);
}

// Fill in defaults for a binding built by the UI.
export function makeBinding(fields) {
  return cleanBinding({
    id: fields.id || newId(),
    name: fields.name ?? "",
    hotkey: fields.hotkey,
    trigger: fields.trigger || "direct",
    show: fields.show || "always",
    scope: fields.scope || "/",
    action: fields.action,
    enabled: fields.enabled ?? true,
    created: fields.created ?? Date.now(),
  });
}

// Action types an existing action can be switched to without new input,
// and the converted action. Anything else needs a fresh binding.
export function convertibleTypes(action) {
  const out = [action.type];
  const element = ["click", "toggle", "autoClick"].includes(action.type);
  if (element) {
    if (action.type !== "click") out.push("click");
    if (action.type !== "autoClick") out.push("autoClick");
    if (action.type !== "toggle" && isStr(action.selectorAlt)) out.push("toggle");
  }
  if (action.type !== "hint") out.push("hint");
  return out;
}

export function convertAction(action, type) {
  if (type === action.type) return action;
  if (!convertibleTypes(action).includes(type)) return null;
  if (type === "hint") return { type: "hint" };
  const { selector, iframe, selectorAlt, selectorAltIframe } = action;
  const el = { selector };
  if (iframe) el.iframe = iframe;
  if (selectorAlt) el.selectorAlt = selectorAlt;
  if (selectorAltIframe) el.selectorAltIframe = selectorAltIframe;
  if (type === "autoClick") return { type, ...el, active: false };
  return { type, ...el };
}

// Short description of an action, for lists.
export function actionLabel(a) {
  if (a.type === "builtin") return a.name;
  if (a.type === "emulate") return `emulate ${[...a.hotkey.mods, a.hotkey.key].join("+")}`;
  if (a.type === "scroll") return a.to ? `scroll ${a.to}` : `scroll ${a.dy > 0 ? "down" : "up"}`;
  return a.type;
}
