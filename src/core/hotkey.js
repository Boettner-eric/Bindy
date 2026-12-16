export const MODIFIER_KEYS = ["Control", "Meta", "Alt", "Shift"];

export function formatHotkey(e) {
  const parts = [];
  if (e.ctrlKey) parts.push("ctrl");
  if (e.metaKey) parts.push("meta");
  if (e.altKey) parts.push("alt");
  if (e.shiftKey) parts.push("shift");
  parts.push(e.key.toLowerCase());
  return parts.join("+");
}

export function isModifierKey(key) {
  return MODIFIER_KEYS.includes(key);
}

export function isPlainEscape(e) {
  return e.key === "Escape" && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey;
}
