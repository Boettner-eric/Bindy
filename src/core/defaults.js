// Bindy's built-in bindings, and how the user's changes to them apply.
// Overrides are stored per built-in name in `defaultOverrides`.

import { formatHotkey } from "./hotkey.js";

const ctrl = (code, key) => ({ code, mods: ["ctrl"], key });

function builtin(name, label, hotkey) {
  return {
    id: `default:${name}`,
    name: label,
    hotkey,
    trigger: "direct",
    show: "always",
    scope: "/",
    action: { type: "builtin", name },
    enabled: true,
    builtin: true,
  };
}

export const DEFAULT_BINDINGS = [
  builtin("toggleBindingMode", "bind", ctrl("KeyB", "b")),
  builtin("editBinding", "edit", ctrl("KeyE", "e")),
  builtin("focusBar", "focus bar", ctrl("KeyF", "f")),
  builtin("toggleBarHidden", "hide bar", ctrl("KeyH", "h")),
  builtin("openSettings", "settings", ctrl("KeyS", "s")),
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
