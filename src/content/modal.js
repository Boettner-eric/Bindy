// On-page dialogs. A wizard is one modal whose steps are awaited in turn:
//
//   const w = openWizard("New binding");
//   const name = await w.text("Name this binding");   // null if cancelled
//   ...
//   w.close();
//
// Every step resolves to a value, or to null when the user cancels, so a flow
// is a plain async function instead of a chain of callbacks.

import { deepActiveElement, mountUi } from "./ui.js";
import { hotkeyFromEvent, isModifierKey, isPlainEscape } from "../core/hotkey.js";

const LIST_HINT = "j/k to move · Enter to select · Esc to cancel";

let current = null; // the open wizard

// True while a wizard is on screen (not while it's hidden for picking).
export function isModalOpen() {
  return !!current && !current.hidden;
}

export function closeModal() {
  current?.close();
}

function div(className, text) {
  const el = document.createElement("div");
  el.className = className;
  if (text !== undefined) el.textContent = text;
  return el;
}

export function openWizard(titleText = "") {
  closeModal();

  const overlay = div("bindy-overlay");
  overlay.tabIndex = -1;
  const modal = div("bindy-modal");
  const title = div("bindy-modal__title", titleText);
  modal.appendChild(title);

  // Keys typed into the wizard are Bindy's; don't let them bubble on to the
  // page's own shortcuts (typing "k" in a name shouldn't pause a video).
  for (const type of ["keydown", "keyup", "keypress"]) {
    modal.addEventListener(type, (e) => e.stopPropagation());
  }

  const preFocus = deepActiveElement();
  let resolveStep = null;
  let cleanupStep = null;
  let closed = false;

  function clearStep() {
    cleanupStep?.();
    cleanupStep = null;
    while (modal.lastChild && modal.lastChild !== title) modal.lastChild.remove();
  }

  function settle(value) {
    const resolve = resolveStep;
    resolveStep = null;
    clearStep();
    resolve?.(value);
  }

  // setup(done) builds the step and returns its cleanup.
  function step(text, setup) {
    if (closed) return Promise.resolve(null);
    settle(null);
    title.textContent = text;
    return new Promise((resolve) => {
      resolveStep = resolve;
      cleanupStep = setup(settle) || null;
    });
  }

  function onDocumentKey(handler) {
    const listener = (ev) => handler(ev);
    document.addEventListener("keydown", listener, true);
    return () => document.removeEventListener("keydown", listener, true);
  }

  const w = {
    hidden: false,

    // Resolves to the chosen index.
    list(text, labels, { selected = 0, hint = LIST_HINT } = {}) {
      return step(text, (done) => {
        const list = div("bindy-modal__list");
        let active = Math.min(Math.max(selected, 0), labels.length - 1);
        const items = labels.map((label, i) => {
          const item = div("bindy-modal__list-item", label);
          item.addEventListener("click", () => done(i));
          list.appendChild(item);
          return item;
        });
        const highlight = (i) => {
          items[active]?.classList.remove("bindy-modal__list-item--active");
          active = i;
          items[active]?.classList.add("bindy-modal__list-item--active");
          items[active]?.scrollIntoView({ block: "nearest" });
        };
        highlight(active);
        modal.append(list, div("bindy-modal__hint", hint));
        return onDocumentKey((ev) => {
          if (w.hidden) return;
          ev.stopPropagation();
          if (isPlainEscape(ev)) {
            ev.preventDefault();
            done(null);
          } else if (ev.key === "ArrowDown" || ev.key === "j") {
            ev.preventDefault();
            highlight((active + 1) % items.length);
          } else if (ev.key === "ArrowUp" || ev.key === "k") {
            ev.preventDefault();
            highlight((active - 1 + items.length) % items.length);
          } else if (ev.key === "Enter") {
            ev.preventDefault();
            done(active);
          }
        });
      });
    },

    // Resolves to the trimmed, non-empty text.
    text(text, { placeholder = "", value = "", hint = "Enter to continue · Esc to cancel" } = {}) {
      return step(text, (done) => {
        const input = document.createElement("input");
        input.className = "bindy-modal__input";
        input.type = "text";
        input.placeholder = placeholder;
        input.value = value;
        modal.append(input, div("bindy-modal__hint", hint));
        requestAnimationFrame(() => {
          input.focus();
          input.select();
        });
        input.addEventListener("keydown", (ev) => {
          if (isPlainEscape(ev)) {
            ev.preventDefault();
            done(null);
          } else if (ev.key === "Enter") {
            ev.preventDefault();
            const v = input.value.trim();
            if (v) done(v);
          }
        });
      });
    },

    // Resolves to a hotkey ({ code, mods, key }).
    key(text, { hint = "Press a key · Esc to cancel" } = {}) {
      return step(text, (done) => {
        modal.appendChild(div("bindy-modal__hint", hint));
        return onDocumentKey((ev) => {
          if (w.hidden) return;
          ev.preventDefault();
          ev.stopPropagation();
          if (isPlainEscape(ev)) return done(null);
          if (isModifierKey(ev.key)) return;
          done(hotkeyFromEvent(ev));
        });
      });
    },

    // A message; resolves to true on Enter, null on Escape.
    message(text, { hint = "Esc to close" } = {}) {
      return step(text, (done) => {
        modal.appendChild(div("bindy-modal__hint", hint));
        return onDocumentKey((ev) => {
          if (w.hidden) return;
          ev.stopPropagation();
          if (isPlainEscape(ev)) {
            ev.preventDefault();
            done(null);
          } else if (ev.key === "Enter") {
            ev.preventDefault();
            done(true);
          }
        });
      });
    },

    // Step aside while the user clicks something on the page.
    hide() {
      w.hidden = true;
      overlay.remove();
      modal.remove();
    },

    show() {
      if (closed) return;
      w.hidden = false;
      mountUi(overlay);
      mountUi(modal);
      overlay.focus({ preventScroll: true });
    },

    close() {
      if (closed) return;
      closed = true;
      settle(null);
      overlay.remove();
      modal.remove();
      if (current === w) current = null;
      if (preFocus?.isConnected) preFocus.focus({ preventScroll: true });
    },
  };

  overlay.addEventListener("click", () => w.close());
  current = w;
  w.show();
  return w;
}

// One list in its own modal; resolves to the chosen index or null.
export async function pickFromList(titleText, labels, options) {
  const w = openWizard(titleText);
  try {
    return await w.list(titleText, labels, options);
  } finally {
    w.close();
  }
}
