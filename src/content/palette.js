// The command palette: a search box over this page's bindings, every
// command, and the open tabs.
//
//   const p = openPalette({ items, onRun, onBind });
//   p.addItems(more);   // items that arrive later (the tab list)
//   p.close();
//
// An item is { label, group, hotkey?, search?, bindable?, splittable? }.
// Enter runs the highlighted one, Tab binds it (when bindable), Shift+Enter
// splits it with this tab (when splittable). Each closes the palette first
// and puts focus back where it was.

import { deepActiveElement, mountUi } from "./ui.js";
import { isPlainEscape } from "../core/hotkey.js";
import { rankItems } from "../core/fuzzy.js";

const MAX_ROWS = 60;

let current = null;

export const isPaletteOpen = () => !!current;

export function closePalette() {
  current?.close();
}

function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

// The label with matched letters marked.
function highlighted(label, positions) {
  const span = el("span", "bindy-palette__label");
  const marks = new Set(positions);
  let run = "";
  let inMark = false;
  const flush = () => {
    if (!run) return;
    span.appendChild(inMark ? el("mark", "", run) : document.createTextNode(run));
    run = "";
  };
  for (let i = 0; i < label.length; i++) {
    const m = marks.has(i);
    if (m !== inMark) {
      flush();
      inMark = m;
    }
    run += label[i];
  }
  flush();
  return span;
}

export function openPalette({ items, onRun, onBind, onSplit, placeholder = "Run a command, binding or tab…" }) {
  closePalette();
  const preFocus = deepActiveElement();
  let all = [...items];
  let shown = [];
  let active = 0;
  let closed = false;

  const overlay = el("div", "bindy-overlay");
  const box = el("div", "bindy-palette");
  const input = el("input", "bindy-palette__input");
  input.type = "text";
  input.placeholder = placeholder;
  input.spellcheck = false;
  input.autocomplete = "off";
  const list = el("div", "bindy-palette__list");
  const footer = el("div", "bindy-palette__hint");
  box.append(input, list, footer);

  // Keys typed here are Bindy's, not the page's.
  for (const type of ["keydown", "keyup", "keypress"]) box.addEventListener(type, (e) => e.stopPropagation());

  function renderFooter() {
    const item = shown[active]?.item;
    const parts = ["↑↓ to move", item?.tab ? "Enter to switch" : "Enter to run"];
    if (item?.splittable) parts.push("Shift+Enter to split with this tab");
    if (item?.bindable) parts.push(item.binding ? "Tab to change its key" : "Tab to bind a key");
    parts.push("Esc to close");
    const text = parts.join(" · ");
    if (footer.textContent !== text) footer.textContent = text;
  }

  function highlight(i) {
    list.children[active]?.classList.remove("bindy-palette__row--active");
    active = i;
    const row = list.children[active];
    row?.classList.add("bindy-palette__row--active");
    row?.scrollIntoView({ block: "nearest" });
    renderFooter();
  }

  function render() {
    shown = rankItems(input.value, all, { extra: (x) => x.search || "" }).slice(0, MAX_ROWS);
    list.textContent = "";
    shown.forEach(({ item, positions }, i) => {
      const row = el("div", "bindy-palette__row");
      row.appendChild(highlighted(item.label, positions));
      if (item.detail) row.appendChild(el("span", "bindy-palette__detail", item.detail));
      const right = el("span", "bindy-palette__right");
      if (item.hotkey) right.appendChild(el("span", "bindy-palette__key", item.hotkey));
      right.appendChild(el("span", "bindy-palette__group", item.group));
      row.appendChild(right);
      row.addEventListener("mousedown", (e) => e.preventDefault());
      row.addEventListener("click", () => choose(i, onRun));
      list.appendChild(row);
    });
    if (!shown.length) list.appendChild(el("div", "bindy-palette__empty", "Nothing matches"));
    active = -1;
    highlight(0);
  }

  function choose(i, handler) {
    const item = shown[i]?.item;
    if (!item) return;
    close();
    handler(item);
  }

  input.addEventListener("input", render);
  input.addEventListener("keydown", (e) => {
    const down = e.key === "ArrowDown" || (e.ctrlKey && (e.key === "n" || e.key === "j"));
    const up = e.key === "ArrowUp" || (e.ctrlKey && (e.key === "p" || e.key === "k"));
    if (isPlainEscape(e)) {
      e.preventDefault();
      close();
    } else if (down || up) {
      e.preventDefault();
      if (shown.length) highlight((active + (down ? 1 : -1) + shown.length) % shown.length);
    } else if (e.key === "Enter" && e.shiftKey) {
      e.preventDefault();
      if (shown[active]?.item.splittable) choose(active, onSplit);
    } else if (e.key === "Enter") {
      e.preventDefault();
      choose(active, onRun);
    } else if (e.key === "Tab") {
      e.preventDefault();
      if (shown[active]?.item.bindable) choose(active, onBind);
    }
  });
  overlay.addEventListener("click", () => close());
  // Clicking the box outside the input shouldn't take focus from it.
  box.addEventListener("mousedown", (e) => {
    if (e.target !== input) e.preventDefault();
  });

  function close() {
    if (closed) return;
    closed = true;
    overlay.remove();
    box.remove();
    if (current === handle) current = null;
    if (preFocus?.isConnected && preFocus !== document.body) preFocus.focus({ preventScroll: true });
    else input.blur();
  }

  const handle = {
    addItems(more) {
      if (closed || !more.length) return;
      const keep = shown[active]?.item;
      all = [...all, ...more];
      render();
      const i = shown.findIndex((s) => s.item === keep);
      if (i > 0) highlight(i);
    },
    close,
  };

  current = handle;
  render();
  mountUi(overlay);
  mountUi(box);
  input.focus({ preventScroll: true });
  return handle;
}
