// Letter hints over clickable elements, for quick bind.

import { mountUi } from "./ui.js";
import { HINT_ALPHABET, hintLabels } from "../core/hint-labels.js";

const CLICKABLE = [
  "a[href]",
  "button",
  "input:not([type=hidden])",
  "select",
  "textarea",
  "summary",
  "label[for]",
  "[onclick]",
  "[tabindex]:not([tabindex='-1'])",
  "[contenteditable='']",
  "[contenteditable='true']",
  ...["button", "link", "tab", "menuitem", "menuitemcheckbox", "menuitemradio", "checkbox", "radio", "switch", "option", "treeitem", "combobox"].map((r) => `[role='${r}']`),
].join(",");

const MAX_HINTS = 500;

// Every root to search: the document and open shadow roots inside it.
function* roots(root = document) {
  yield root;
  for (const el of root.querySelectorAll("*")) {
    if (el.shadowRoot) yield* roots(el.shadowRoot);
  }
}

function isShown(el, rect) {
  if (rect.width < 3 || rect.height < 3) return false;
  if (rect.bottom <= 0 || rect.right <= 0 || rect.top >= innerHeight || rect.left >= innerWidth) return false;
  const style = getComputedStyle(el);
  if (style.visibility === "hidden" || style.opacity === "0" || el.disabled) return false;
  // Something else drawn on top of its centre (a modal, a sticky header)?
  const x = Math.min(Math.max(rect.left + rect.width / 2, 0), innerWidth - 1);
  const y = Math.min(Math.max(rect.top + rect.height / 2, 0), innerHeight - 1);
  const hit = el.getRootNode().elementFromPoint?.(x, y);
  // Bindy's own bar or banner on top doesn't count as covering it.
  if (hit?.tagName === "BINDY-UI") return true;
  return !!hit && (hit === el || el.contains(hit) || hit.contains(el));
}

const near = (a, b) => Math.abs(a.left - b.left) < 4 && Math.abs(a.top - b.top) < 4 && Math.abs(a.right - b.right) < 4 && Math.abs(a.bottom - b.bottom) < 4;

// Visible clickable elements in this frame, in document order.
export function collectHintTargets() {
  const found = [];
  const rects = new Map();
  for (const root of roots()) {
    for (const el of root.querySelectorAll(CLICKABLE)) {
      if (el.tagName === "BINDY-UI") continue;
      const rect = el.getBoundingClientRect();
      if (!isShown(el, rect)) continue;
      // A link wrapping a button (or similar) is one target, not two.
      const parent = el.parentElement?.closest(CLICKABLE);
      if (parent && rects.has(parent) && near(rects.get(parent), rect)) continue;
      rects.set(el, rect);
      found.push(el);
      if (found.length >= MAX_HINTS) return found;
    }
  }
  return found;
}

// Draws hints and narrows them as letters are typed.
//   const h = showHints(targets);
//   h.type("s")   -> the element once a label is complete, else null
//   h.backspace()
//   h.destroy()
export function showHints(targets) {
  const labels = hintLabels(targets.length);
  const layer = document.createElement("div");
  layer.className = "bindy-hints";
  const marks = targets.map((el, i) => {
    const mark = document.createElement("span");
    mark.className = "bindy-hint";
    const typed = document.createElement("span");
    typed.className = "bindy-hint__typed";
    const rest = document.createElement("span");
    mark.append(typed, rest);
    layer.appendChild(mark);
    return { el, label: labels[i], mark, typed, rest };
  });
  let prefix = "";

  function place() {
    for (const m of marks) {
      const r = m.el.getBoundingClientRect();
      m.mark.style.left = `${Math.max(0, Math.min(r.left, innerWidth - 24))}px`;
      m.mark.style.top = `${Math.max(0, Math.min(r.top, innerHeight - 16))}px`;
    }
  }

  function render() {
    for (const m of marks) {
      const match = m.label.startsWith(prefix);
      m.mark.hidden = !match;
      if (!match) continue;
      m.typed.textContent = prefix.toUpperCase();
      m.rest.textContent = m.label.slice(prefix.length).toUpperCase();
    }
  }

  let frame = 0;
  const onScroll = () => {
    cancelAnimationFrame(frame);
    frame = requestAnimationFrame(place);
  };
  addEventListener("scroll", onScroll, { capture: true, passive: true });
  addEventListener("resize", onScroll, { passive: true });

  place();
  render();
  mountUi(layer);

  return {
    count: marks.length,
    // Returns true if the letter was a hint letter.
    accepts: (ch) => HINT_ALPHABET.includes(ch),
    type(ch) {
      const next = prefix + ch;
      if (!marks.some((m) => m.label.startsWith(next))) return null;
      prefix = next;
      render();
      return marks.find((m) => m.label === prefix)?.el || null;
    },
    backspace() {
      prefix = prefix.slice(0, -1);
      render();
    },
    destroy() {
      removeEventListener("scroll", onScroll, { capture: true });
      removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
      layer.remove();
    },
  };
}

const TEXT_FIELDS = [
  "textarea",
  "[contenteditable='']",
  "[contenteditable='true']",
  ...["", "text", "search", "email", "url", "tel", "password", "number"].map((t) => (t ? `input[type='${t}' i]` : "input:not([type])")),
].join(",");

// The first text field in view that can be typed into, or null.
export function firstTextField() {
  for (const root of roots()) {
    for (const el of root.querySelectorAll(TEXT_FIELDS)) {
      if (el.disabled || el.readOnly) continue;
      if (isShown(el, el.getBoundingClientRect())) return el;
    }
  }
  return null;
}
