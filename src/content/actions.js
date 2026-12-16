// Running a binding's action.

import { dispatchToIframe, sendToWorker } from "./frames.js";
import { firstTextField } from "./hints.js";
import { pickFromList } from "./modal.js";
import { activateElement, isVisible, safeQuery } from "./selector.js";
import { deepActiveElement, mountUi, uiHost } from "./ui.js";
import { commandOf, isWorkerCommand } from "../core/commands.js";
import { eventInitForHotkey } from "../core/hotkey.js";
import { toggleAutoClick } from "../core/storage.js";
import { LAYOUTS, THEMES, setLayout, setTheme } from "../core/themes.js";

// Click an element in this frame or a child frame. With an alternate, the
// first visible one wins (a toggle's second element, or a fallback).
function clickElement(a) {
  const primaryFrame = a.iframe || null;
  const altFrame = a.selectorAlt ? a.selectorAltIframe || null : null;

  if (!a.selectorAlt || primaryFrame === altFrame) {
    // Same frame: it can check visibility and fall back itself.
    if (primaryFrame) return dispatchToIframe(primaryFrame, a.selector, a.selectorAlt || null);
    const el = safeQuery(a.selector);
    const alt = a.selectorAlt ? safeQuery(a.selectorAlt) : null;
    const target = el && isVisible(el) ? el : alt && isVisible(alt) ? alt : el || alt;
    if (!target) return false;
    activateElement(target);
    return true;
  }

  // The two elements are in different frames: each fires only if visible.
  if (primaryFrame) dispatchToIframe(primaryFrame, a.selector, null);
  else {
    const el = safeQuery(a.selector);
    if (el) activateElement(el);
  }
  if (altFrame) dispatchToIframe(altFrame, a.selectorAlt, null);
  else {
    const alt = safeQuery(a.selectorAlt);
    if (alt && isVisible(alt)) activateElement(alt);
  }
  return true;
}

// Returns true if the key press was used (and should be swallowed).
export function executeBinding(binding, ctx) {
  const a = binding.action;
  switch (a.type) {
    case "click":
    case "toggle":
      return clickElement(a);
    case "autoClick":
      toggleAutoClick(binding.id);
      return true;
    case "emulate": {
      const target = deepActiveElement() || document.body;
      target.dispatchEvent(new KeyboardEvent("keydown", { ...eventInitForHotkey(a.hotkey), bubbles: true, cancelable: true, composed: true }));
      return true;
    }
    case "hint":
      // Shown in the bar only; let the key do whatever it normally does.
      return false;
    case "builtin":
      return runCommand(a.name, ctx);
  }
  return false;
}

// The element scroll commands move: the scrollable box around the focused
// element or the middle of the window (a mail list, a chat), else the page.
function scrollTarget() {
  let el = deepActiveElement();
  if (!el || el === document.body || el === document.documentElement || el === uiHost) {
    el = document.elementFromPoint(innerWidth / 2, innerHeight / 2);
  }
  while (el && el !== document.body && el !== document.documentElement && el !== uiHost) {
    const { overflowY } = getComputedStyle(el);
    if (/auto|scroll|overlay/.test(overflowY) && el.scrollHeight > el.clientHeight + 1) return el;
    el = el.parentElement || el.getRootNode().host;
  }
  return document.scrollingElement || document.documentElement;
}

function scrollBy(dy) {
  scrollTarget().scrollBy({ top: dy, behavior: "smooth" });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API here (or the page's permissions policy blocks it):
    // copy from a text area in Bindy's own UI instead.
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.cssText = "position:fixed;opacity:0;pointer-events:none";
    const before = deepActiveElement();
    mountUi(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    before?.focus?.({ preventScroll: true });
    return ok;
  }
}

async function copy(ctx, text, what) {
  ctx.notify?.((await copyText(text)) ? `Copied ${what}` : `Couldn't copy ${what}`);
}

// Runs a command (core/commands.js). Browser ones go to the service worker.
export function runCommand(name, ctx) {
  if (isWorkerCommand(name)) {
    sendToWorker({ type: "bindy-command", name }).then((res) => {
      if (res && !res.ok) ctx.notify?.(`${commandOf(name).label} didn't work: ${res.error}`);
    });
    return true;
  }
  switch (name) {
    case "palette":
      ctx.openPalette();
      return true;
    case "clickHint":
      ctx.clickByHint();
      return true;
    case "focusInput": {
      const field = firstTextField();
      if (field) field.focus();
      else ctx.notify?.("No text field in view");
      return true;
    }
    case "scrollDown":
      scrollBy(300);
      return true;
    case "scrollUp":
      scrollBy(-300);
      return true;
    case "pageDown":
      scrollBy(innerHeight * 0.85);
      return true;
    case "pageUp":
      scrollBy(-innerHeight * 0.85);
      return true;
    case "scrollToTop": {
      const t = scrollTarget();
      t.scrollTo({ top: 0, behavior: "smooth" });
      return true;
    }
    case "scrollToBottom": {
      const t = scrollTarget();
      t.scrollTo({ top: t.scrollHeight, behavior: "smooth" });
      return true;
    }
    case "copyUrl":
      copy(ctx, location.href, "page URL");
      return true;
    case "copyMarkdownLink": {
      const title = (document.title || location.href).replace(/[[\]]/g, "\\$&");
      copy(ctx, `[${title}](${location.href})`, "Markdown link");
      return true;
    }
    case "print":
      window.print();
      return true;
    case "toggleBindingMode":
      ctx.toggleBindingMode();
      return true;
    case "editBinding":
      ctx.editBindings();
      return true;
    case "keyboardMap":
      ctx.openKeyboardMap();
      return true;
    case "toggleBarHidden":
      ctx.toggleBarHidden();
      return true;
    case "changeTheme":
      openThemePicker();
      return true;
    case "changeLayout":
      openLayoutPicker();
      return true;
    case "openSettings":
      // Opened by the service worker, so settings.html needn't be web-accessible.
      sendToWorker({ type: "bindy-open-settings" });
      return true;
    case "blur":
      deepActiveElement()?.blur();
      return true;
  }
  return false;
}

export async function openThemePicker() {
  const names = [...THEMES.map((t) => t.name), "Arc"];
  const i = await pickFromList("Choose theme", names);
  if (i !== null) setTheme(names[i]);
}

export async function openLayoutPicker() {
  const i = await pickFromList("Choose layout", ["Bottom bar", "Sidebar"]);
  if (i !== null) setLayout(LAYOUTS[i]);
}
