// The bar of hotkey chips.

import { formatHotkey, hasMainModifier } from "../core/hotkey.js";
import { MODES, modeOf } from "../core/schema.js";

export function createBar() {
  const bar = document.createElement("div");
  bar.className = "bindy-bar";
  bar.tabIndex = -1;
  return bar;
}

export function createFocusTrap() {
  const trap = document.createElement("div");
  trap.className = "bindy-focus-trap";
  trap.tabIndex = -1;
  return trap;
}

function sortBindings(bindings) {
  const rank = (b) => MODES.indexOf(modeOf(b));
  return [...bindings].sort(
    (a, b) =>
      rank(a) - rank(b) ||
      hasMainModifier(a.hotkey) - hasMainModifier(b.hotkey) ||
      formatHotkey(a.hotkey).localeCompare(formatHotkey(b.hotkey)),
  );
}

// Bindings shown "always" come first; "layer" ones follow a separator and
// appear only while the bar is focused.
export function renderBar(bar, bindings) {
  bar.textContent = "";
  const all = sortBindings(bindings);
  const always = all.filter((b) => b.show === "always");
  const layer = all.filter((b) => b.show !== "always");
  for (const b of always) bar.appendChild(makeChip(b));
  if (layer.length) {
    const sep = document.createElement("span");
    sep.className = "bindy-chip-sep";
    sep.setAttribute("aria-hidden", "true");
    bar.appendChild(sep);
    for (const b of layer) bar.appendChild(makeChip(b));
  }
}

function makeChip(b) {
  const chip = document.createElement("span");
  const cls = ["bindy-chip"];
  if (b.builtin) cls.push("bindy-chip--default");
  if (b.trigger === "leader") cls.push("bindy-chip--focused");
  if (b.show !== "always") cls.push("bindy-chip--unpinned");
  if (b.action.type === "autoClick") cls.push(b.action.active ? "bindy-chip--auto-on" : "bindy-chip--auto-off");
  chip.className = cls.join(" ");
  const key = formatHotkey(b.hotkey);
  chip.textContent = b.name ? `[${key}] ${b.name}` : `[${key}]`;
  return chip;
}

export function setBarHidden(bar, hidden) {
  bar.classList.toggle("bindy-bar--hidden", hidden);
}

export function setBarActive(bar, active) {
  bar.classList.toggle("bindy-bar--active", active);
}

export function createDirections() {
  const el = document.createElement("div");
  el.className = "bindy-directions bindy-directions--hidden";
  return el;
}

export function showDirections(el, text) {
  el.textContent = text;
  el.classList.remove("bindy-directions--hidden");
}

export function hideDirections(el) {
  el.classList.add("bindy-directions--hidden");
}
