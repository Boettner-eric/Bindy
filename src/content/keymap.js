// The keyboard map: a keyboard showing what every key does on this page, one
// layer at a time (no modifier, shift, ctrl… and the leader layer), with the
// clashes marked. Opened from the command palette.
//
//   openKeymap({ getSlots, leader, page, onChangeKey });
//
// Hold a modifier to see its layer; press a key, or point at one, to see
// everything on it. The leader key switches to the leader layer.

import { deepActiveElement, mountUi } from "./ui.js";
import { eventMods, formatHotkey, hotkeyMatches, isModifierKey, isPlainEscape, labelForCode, MOD_ORDER } from "../core/hotkey.js";
import { clashesOf, slotKey } from "../core/keymap.js";

const MODS = ["shift", "ctrl", "alt", "meta"];

// A US keyboard by KeyboardEvent.code; [code, width in key units]. Each row is 15 units.
const letters = (s) => [...s].map((c) => [`Key${c.toUpperCase()}`]);
const BOARD = (mac) => [
  [["Backquote"], ..."1234567890".split("").map((d) => [`Digit${d}`]), ["Minus"], ["Equal"], ["Backspace", 2]],
  [["Tab", 1.5], ...letters("qwertyuiop"), ["BracketLeft"], ["BracketRight"], ["Backslash", 1.5]],
  [["CapsLock", 1.75], ...letters("asdfghjkl"), ["Semicolon"], ["Quote"], ["Enter", 2.25]],
  [["mod:shift", 2.25], ...letters("zxcvbnm"), ["Comma"], ["Period"], ["Slash"], ["mod:shift", 2.75]],
  [["mod:ctrl", 1.25], ...(mac ? [["mod:alt", 1.25], ["mod:meta", 1.5]] : [["mod:meta", 1.25], ["mod:alt", 1.5]]), ["Space", 7], ["ArrowLeft"], ["ArrowUp"], ["ArrowDown"], ["ArrowRight"]],
];
const CAPS = { Backspace: "⌫", Tab: "tab", CapsLock: "caps", Enter: "enter", Space: "space", ArrowLeft: "←", ArrowUp: "↑", ArrowDown: "↓", ArrowRight: "→" };
const capOf = (code) => CAPS[code] || labelForCode(code) || code;
const UNBINDABLE = new Set(["CapsLock"]);

const KIND = { user: "yours", bindy: "Bindy", site: "site key", browser: "browser", text: "text editing" };

let current = null;

export const isKeymapOpen = () => !!current;
export const closeKeymap = () => current?.close();
export const refreshKeymap = () => current?.refresh();
export const keymapLeader = () => current?.toggleLeader();

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

const sameMods = (a, b) => a.length === b.length && a.every((m) => b.includes(m));
const keyText = (layer, hotkey) => `${layer === "leader" ? "leader " : ""}${formatHotkey(hotkey)}`;
const whereText = (b) => (b.scope === "/" ? "every page" : b.scope);

function statusText(e, slot) {
  const winner = slot.entries.find((x) => x.status === "runs");
  switch (e.status) {
    case "runs":
      return e.kind === "text" ? "in text fields" : e.kind === "site" ? "passes to the site" : "runs";
    case "overridden":
      return e.kind === "text" ? "taken over in text fields" : "taken over";
    case "shadowed":
      return `never runs: “${winner?.name}” comes first`;
    case "blocked":
      return "never runs: the browser keeps this key";
    default:
      return e.kind === "text" ? "in text fields" : "";
  }
}

// One line saying what clashes on a key.
export function clashText(slot) {
  const winner = slot.entries.find((e) => e.status === "runs");
  if (slot.clash === "conflict") {
    const lost = slot.entries.find((e) => e.status === "shadowed" || e.status === "blocked");
    return lost.status === "blocked"
      ? `“${lost.name}” never runs: the browser keeps this key for “${winner.name}”`
      : `“${lost.name}” never runs: “${winner.name}” comes first`;
  }
  const over = slot.entries.find((e) => e.status === "overridden");
  if (over.kind === "text") return `“${winner.name}” takes over “${over.name}” in text fields`;
  if (over.kind === "site") return `“${winner.name}” takes over the site's “${over.name}”`;
  return `“${winner.name}” takes over the browser's “${over.name}”`;
}

export function openKeymap({ getSlots, leader = null, page = "", platform = "other", onChangeKey, view: start = {} }) {
  closeKeymap();
  const preFocus = deepActiveElement();
  let slots = getSlots();
  let layer = start.layer || "direct";
  let chosen = start.mods || []; // the modifiers picked by clicking or by pressing a key
  let held = []; // the modifiers held down right now
  let selected = null; // { key, code } of the key picked, or pointed at
  let hovered = null;
  let closed = false;

  // Modifiers in Bindy's order, as hotkeys store them.
  const mods = () => MOD_ORDER.filter((m) => (held.length ? held : chosen).includes(m));
  const keyFor = (code) => slotKey(layer, { code, mods: mods(), key: "" });
  const hotkeyFor = (code) => ({ code, mods: mods(), key: labelForCode(code) || code });
  if (start.select) selected = { key: keyFor(start.select), code: start.select };

  const overlay = el("div", "bindy-overlay");
  const box = el("div", "bindy-km");
  box.tabIndex = -1;
  const head = el("div", "bindy-km__head");
  head.append(el("span", "bindy-km__title", "Keyboard map"), el("span", "bindy-km__page", page));
  const layers = el("div", "bindy-km__layers");
  const board = el("div", "bindy-km__board");
  const other = el("div", "bindy-km__other");
  const detail = el("div", "bindy-km__detail");
  const foot = el("div", "bindy-km__foot");
  box.append(head, layers, board, other, detail, foot);

  // --- Layer buttons ---

  const leaderBtn = el("button", "bindy-km__layer", "leader");
  leaderBtn.title = leader ? `The keys after ${formatHotkey(leader)}` : "The keys after the leader";
  leaderBtn.addEventListener("click", () => toggleLeader());
  const modBtns = MODS.map((m) => {
    const b = el("button", "bindy-km__layer", m);
    b.addEventListener("click", () => toggleMod(m));
    return [m, b];
  });
  layers.append(leaderBtn, el("span", "bindy-km__sep"), ...modBtns.map(([, b]) => b), el("span", "bindy-km__tip", "hold a modifier, or press a key"));

  function toggleMod(m) {
    chosen = chosen.includes(m) ? chosen.filter((x) => x !== m) : [...chosen, m];
    selected = null;
    render();
  }

  function toggleLeader() {
    layer = layer === "leader" ? "direct" : "leader";
    selected = null;
    render();
  }

  // --- The keyboard ---

  const keyEls = new Map(); // code → element
  const modEls = [];
  for (const row of BOARD(platform === "mac")) {
    const r = el("div", "bindy-km__row");
    for (const [code, width = 1] of row) {
      const k = el("div", "bindy-km__key");
      k.style.flexGrow = String(width);
      if (code.startsWith("mod:")) {
        const m = code.slice(4);
        k.classList.add("bindy-km__key--mod");
        k.append(el("span", "bindy-km__cap", m));
        k.addEventListener("click", () => toggleMod(m));
        modEls.push([m, k]);
      } else if (UNBINDABLE.has(code)) {
        k.classList.add("bindy-km__key--mod");
        k.append(el("span", "bindy-km__cap", capOf(code)));
      } else {
        k.dataset.code = code;
        k.append(el("span", "bindy-km__cap", capOf(code)), el("span", "bindy-km__what"));
        k.addEventListener("click", () => select(keyFor(code), code));
        k.addEventListener("mouseenter", () => hover(keyFor(code), code));
        k.addEventListener("mouseleave", () => hover(null));
        keyEls.set(code, k);
      }
      r.appendChild(k);
    }
    board.appendChild(r);
  }

  function kindOf(slot) {
    const w = slot?.entries.find((e) => e.status === "runs");
    return w ? (w.kind === "site" ? "user" : w.kind) : "empty";
  }

  function renderBoard() {
    leaderBtn.classList.toggle("bindy-km__layer--on", layer === "leader");
    for (const [m, b] of modBtns) b.classList.toggle("bindy-km__layer--on", mods().includes(m));
    for (const [m, k] of modEls) k.classList.toggle("bindy-km__key--on", mods().includes(m));
    for (const [code, k] of keyEls) {
      const slot = slots.get(keyFor(code));
      const winner = slot?.entries.find((e) => e.status === "runs");
      k.className = `bindy-km__key bindy-km__key--${kindOf(slot)}`;
      if (slot?.clash) k.classList.add(`bindy-km__key--${slot.clash}`);
      if (selected?.key === keyFor(code)) k.classList.add("bindy-km__key--selected");
      if (winner?.binding && layer === "leader" && winner.binding.trigger === "direct") k.classList.add("bindy-km__key--fallback");
      k.lastChild.textContent = winner?.short || winner?.name || "";
      k.title = slot ? slot.entries.map((e) => e.name).join(" · ") : "";
    }
    // Keys that aren't on the drawing (F-keys, Escape, Home…) in this layer.
    other.textContent = "";
    const drawn = new Set(keyEls.keys());
    const rest = [...slots.values()].filter((s) => s.layer === layer && sameMods(s.hotkey.mods, mods()) && !drawn.has(s.hotkey.code));
    if (rest.length) {
      other.append(el("span", "bindy-km__other-label", "Other keys"));
      for (const s of rest) {
        const chip = el("button", `bindy-km__chip bindy-km__chip--${kindOf(s)}${s.clash ? ` bindy-km__chip--${s.clash}` : ""}`);
        chip.append(el("span", "bindy-km__chip-key", formatHotkey(s.hotkey)), document.createTextNode(s.entries[0].name));
        const k = slotKey(s.layer, s.hotkey);
        chip.addEventListener("click", () => select(k));
        chip.addEventListener("mouseenter", () => hover(k));
        chip.addEventListener("mouseleave", () => hover(null));
        other.appendChild(chip);
      }
    }
  }

  // --- What's on a key ---

  function renderDetail() {
    detail.textContent = "";
    const at = hovered || selected;
    if (at) return renderKey(at.key, at.code);
    renderSummary();
  }

  function renderKey(key, code) {
    const slot = slots.get(key);
    const top = el("div", "bindy-km__detail-head");
    const hotkey = slot?.hotkey || (code ? hotkeyFor(code) : null);
    if (hotkey) top.append(el("span", "bindy-km__chip-key", keyText(layer, hotkey)));
    top.append(el("span", "", slot ? (slot.clash ? clashText(slot) : "") : "Nothing on this key here"));
    detail.appendChild(top);
    for (const e of slot?.entries || []) {
      const row = el("div", `bindy-km__entry bindy-km__entry--${e.status || "none"}`);
      row.append(el("span", `bindy-km__swatch bindy-km__swatch--${e.kind === "site" ? "user" : e.kind}`), el("span", "bindy-km__entry-name", e.name));
      const meta = [KIND[e.kind]];
      if (e.binding && !e.first) meta.push(whereText(e.binding));
      if (e.reserved) meta.push("pages never see it");
      row.append(el("span", "bindy-km__entry-meta", meta.join(" · ")), el("span", "bindy-km__entry-status", statusText(e, slot)));
      if (e.binding && onChangeKey) {
        const btn = el("button", "bindy-km__btn", "Change key");
        btn.addEventListener("click", () => {
          const b = e.binding;
          close();
          onChangeKey(b);
        });
        row.appendChild(btn);
      }
      detail.appendChild(row);
    }
  }

  function renderSummary() {
    const clashes = clashesOf(slots);
    const bound = [...slots.values()].filter((s) => s.entries.some((e) => e.binding && e.status === "runs")).length;
    detail.appendChild(el("div", "bindy-km__detail-head", clashes.length ? `${clashes.length} ${clashes.length === 1 ? "clash" : "clashes"} on this page` : `No clashes on this page · ${bound} keys bound`));
    for (const s of clashes.slice(0, 6)) {
      const row = el("button", `bindy-km__clash bindy-km__clash--${s.clash}`);
      row.append(el("span", "bindy-km__chip-key", keyText(s.layer, s.hotkey)), el("span", "", clashText(s)));
      row.addEventListener("click", () => {
        layer = s.layer;
        chosen = [...s.hotkey.mods];
        held = [];
        select(slotKey(s.layer, s.hotkey));
      });
      detail.appendChild(row);
    }
    if (clashes.length > 6) detail.appendChild(el("div", "bindy-km__more", `and ${clashes.length - 6} more`));
  }

  // --- Legend ---

  for (const [cls, text] of [["user", "yours"], ["bindy", "Bindy"], ["browser", "browser"], ["text", "text editing"], ["takeover", "takes over"], ["conflict", "never runs"]]) {
    const item = el("span", "bindy-km__legend");
    item.append(el("span", `bindy-km__swatch bindy-km__swatch--${cls}`), document.createTextNode(text));
    foot.appendChild(item);
  }
  foot.appendChild(el("span", "bindy-km__tip", "Esc to close"));

  function render() {
    renderBoard();
    renderDetail();
  }

  function select(key, code) {
    selected = { key, code };
    hovered = null;
    render();
  }

  function hover(key, code) {
    hovered = key ? { key, code } : null;
    renderDetail();
  }

  // --- Keys ---

  box.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (isPlainEscape(e)) {
      e.preventDefault();
      return close();
    }
    if (isModifierKey(e.key)) {
      held = eventMods(e);
      return render();
    }
    e.preventDefault();
    if (leader && hotkeyMatches(leader, e)) return toggleLeader();
    // Show the key that was pressed, in the layer of the modifiers held.
    chosen = eventMods(e);
    held = [];
    if (e.code) select(keyFor(e.code), e.code);
  });
  box.addEventListener("keyup", (e) => {
    e.stopPropagation();
    if (!isModifierKey(e.key)) return;
    const next = eventMods(e);
    if (!sameMods(next, held)) {
      held = next;
      render();
    }
  });
  box.addEventListener("keypress", (e) => e.stopPropagation());
  // Clicks inside keep focus on the map (it has the keys).
  box.addEventListener("mousedown", (e) => e.preventDefault());
  overlay.addEventListener("click", () => close());
  const onBlur = () => {
    if (!held.length) return;
    held = [];
    render();
  };
  window.addEventListener("blur", onBlur);

  function close() {
    if (closed) return;
    closed = true;
    overlay.remove();
    box.remove();
    window.removeEventListener("blur", onBlur);
    if (current === handle) current = null;
    if (preFocus?.isConnected && preFocus !== document.body) preFocus.focus({ preventScroll: true });
  }

  const handle = {
    close,
    toggleLeader,
    refresh() {
      slots = getSlots();
      render();
    },
  };
  current = handle;
  render();
  mountUi(overlay);
  mountUi(box);
  box.focus({ preventScroll: true });
  return handle;
}
