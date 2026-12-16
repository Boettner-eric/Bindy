// Bindy's built-in bindings, and how the user's changes to them apply.
// Overrides are stored per built-in name in `defaultOverrides`.

import { formatHotkey } from "./hotkey.js";

function builtin(name, label, hotkey, trigger = "leader", show = "layer") {
  return {
    id: `default:${name}`,
    name: label,
    hotkey,
    trigger,
    show,
    scope: "/",
    action: { type: "builtin", name },
    enabled: true,
    builtin: true,
  };
}

const key = (code, k) => ({ code, mods: [], key: k });

// The leader opens the layer; Bindy's own actions are single keys inside it.
// The leader's default is a placeholder; it can be changed in settings.
export const LEADER = "leader";

export const DEFAULT_BINDINGS = [
  builtin(LEADER, "bindy", { code: "KeyF", mods: ["ctrl"], key: "f" }, "direct", "always"),
  builtin("toggleBindingMode", "bind", key("KeyB", "b")),
  builtin("editBinding", "edit", key("KeyE", "e")),
  builtin("toggleBarHidden", "hide bar", key("KeyH", "h")),
  builtin("openSettings", "settings", key("KeyS", "s")),
  builtin("palette", "commands", key("KeyK", "k")),
];

// Fields of a built-in the user may change.
export const OVERRIDABLE = ["hotkey", "trigger", "show", "enabled"];

export function defaultNameOf(b) {
  return b.action.name;
}

export function effectiveDefaults(overrides = {}) {
  return DEFAULT_BINDINGS.map((d) => {
    const o = overrides[d.action.name];
    if (!o) return d;
    const merged = { ...d };
    for (const k of OVERRIDABLE) if (o[k] !== undefined) merged[k] = o[k];
    return merged;
  });
}

export function originalDefault(name) {
  return DEFAULT_BINDINGS.find((d) => d.action.name === name) || null;
}

export function originalHotkeyLabel(name) {
  const d = originalDefault(name);
  return d ? formatHotkey(d.hotkey) : "";
}
