// Running a binding's action.

import { dispatchToIframe, sendToWorker } from "./frames.js";
import { pickFromList } from "./modal.js";
import { activateElement, isVisible, safeQuery } from "./selector.js";
import { deepActiveElement } from "./ui.js";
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
    case "scroll":
      if (a.to === "top") window.scrollTo({ top: 0, behavior: "smooth" });
      else if (a.to === "bottom") window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" });
      else window.scrollBy({ top: a.dy, behavior: "smooth" });
      return true;
    case "builtin":
      return runBuiltin(a.name, ctx);
  }
  return false;
}

function runBuiltin(name, ctx) {
  switch (name) {
    case "toggleBindingMode":
      ctx.toggleBindingMode();
      return true;
    case "editBinding":
      ctx.editBindings();
      return true;
    case "focusBar":
      ctx.focusBar();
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
      openSettingsPicker();
      return true;
    case "blur":
      deepActiveElement()?.blur();
      return true;
  }
  return false;
}

export async function openSettingsPicker() {
  const i = await pickFromList("Settings", ["Theme", "Layout", "Open settings page"]);
  if (i === 0) openThemePicker();
  else if (i === 1) openLayoutPicker();
  // Opened by the service worker, so settings.html needn't be web-accessible.
  else if (i === 2) sendToWorker({ type: "bindy-open-settings" });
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
