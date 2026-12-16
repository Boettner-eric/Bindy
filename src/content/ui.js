// Bindy's on-page UI (bar, directions, modals) lives in a closed shadow root.
// The page can see that a <bindy-ui> element exists, but it can't read the
// binding names inside it, restyle it, or see Bindy's theme variables.

import css from "./ui.css";

export let uiHost = null;
export let uiShadow = null;
export let uiContainer = null;

// The element every piece of UI is appended to. Themes are applied to it too.
export function getUiContainer() {
  if (uiContainer) return uiContainer;
  uiHost = document.createElement("bindy-ui");
  uiShadow = uiHost.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = css;
  uiContainer = document.createElement("div");
  uiContainer.className = "bindy-ui";
  uiShadow.append(style, uiContainer);
  return uiContainer;
}

export function mountUi(el) {
  getUiContainer().appendChild(el);
  if (!uiHost.isConnected) {
    (document.body || document.documentElement).appendChild(uiHost);
  }
}

// document.activeElement stops at the shadow host; look inside our own root.
export function deepActiveElement() {
  const active = document.activeElement;
  if (uiHost && active === uiHost) return uiShadow.activeElement || active;
  return active;
}

export function isFromBindyUi(e) {
  return !!uiHost && e.composedPath().includes(uiHost);
}

// The theme's accent colour, for marking a page element during bind mode.
export function uiAccentColor() {
  return getComputedStyle(getUiContainer()).getPropertyValue("--bindy-accent").trim();
}
