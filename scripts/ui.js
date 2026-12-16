// Bindy's on-page UI (bar, directions, modals) lives in a closed shadow root.
// The page can see that a <bindy-ui> element exists, but it can't read the
// binding names inside it, restyle it, or see Bindy's theme variables.

let uiHost = null;
let uiShadow = null;
let uiContainer = null;

// The element every piece of UI is appended to. Themes are applied to it too.
function getUiContainer() {
  if (uiContainer) return uiContainer;
  uiHost = document.createElement("bindy-ui");
  uiShadow = uiHost.attachShadow({ mode: "closed" });
  const style = document.createElement("style");
  style.textContent = BINDY_UI_CSS;
  uiContainer = document.createElement("div");
  uiContainer.className = "bindy-ui";
  uiShadow.append(style, uiContainer);
  return uiContainer;
}

function mountUi(el) {
  getUiContainer().appendChild(el);
  if (!uiHost.isConnected) {
    (document.body || document.documentElement).appendChild(uiHost);
  }
}

// document.activeElement stops at the shadow host; look inside our own root.
function deepActiveElement() {
  const active = document.activeElement;
  if (uiHost && active === uiHost) return uiShadow.activeElement || active;
  return active;
}

function isFromBindyUi(e) {
  return !!uiHost && e.composedPath().includes(uiHost);
}

// The theme's accent colour, for marking a page element during bind mode.
function uiAccentColor() {
  return getComputedStyle(getUiContainer()).getPropertyValue("--bindy-accent").trim();
}
