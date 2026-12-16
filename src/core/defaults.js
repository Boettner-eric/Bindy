// Bindy's built-in bindings, and how user overrides apply to them.

export const DEFAULT_BINDINGS = [
  {
    hotkey: "ctrl+b",
    type: "toggleBindingMode",
    name: "bind",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+e",
    type: "editBinding",
    name: "edit",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+f",
    type: "focusBar",
    name: "focus bar",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+h",
    type: "toggleBarHidden",
    name: "hide bar",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+s",
    type: "openSettings",
    name: "settings",
    builtin: true,
    mode: "pinned",
  },
];

export function splitBindings(allBindings) {
  const overrides = {};
  const userBindings = [];
  for (const b of allBindings) {
    if (b.builtin) {
      overrides[b.type] = b;
    } else {
      userBindings.push(b);
    }
  }
  const defaults = DEFAULT_BINDINGS.map((b) => {
    const o = overrides[b.type];
    if (!o) return b;
    return { ...b, ...o, hotkey: o.hotkey || b.hotkey };
  });
  return { defaults, userBindings };
}
