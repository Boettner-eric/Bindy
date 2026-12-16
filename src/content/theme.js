// Apply a theme or layout to Bindy's on-page UI.

import { getUiContainer } from "./ui.js";

export function applyTheme(theme, root) {
  // Applied inside Bindy's shadow root, never to the page's <html>.
  const el = root || getUiContainer();
  if (theme.name === "Arc") {
    el.classList.add("bindy-theme-arc");
    // Clear any inline overrides from previous static themes
    for (const prop of ["--bindy-bg", "--bindy-bg-deep", "--bindy-text", "--bindy-muted", "--bindy-accent", "--bindy-accent-glow", "--bindy-highlight"]) {
      el.style.removeProperty(prop);
    }
  } else {
    el.classList.remove("bindy-theme-arc");
    el.style.setProperty("--bindy-bg", theme.bg);
    el.style.setProperty("--bindy-bg-deep", theme.bgDeep);
    el.style.setProperty("--bindy-text", theme.text);
    el.style.setProperty("--bindy-muted", theme.muted);
    el.style.setProperty("--bindy-accent", theme.accent);
    el.style.setProperty("--bindy-accent-glow", theme.accentGlow);
    el.style.setProperty("--bindy-highlight", theme.highlight);
  }
}

export function applyLayout(bar, layout) {
  bar.classList.toggle("bindy-bar--sidebar", layout === "sidebar");
}
