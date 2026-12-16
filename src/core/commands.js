// Named actions that aren't about one element: Bindy's own, page helpers, and
// browser actions on tabs and windows. A binding runs one as
// { type: "builtin", name }, and the command palette lists them all.
//
// `worker: true` commands need the browser's tab and window APIs, so the
// service worker runs them for the tab that asked (see worker/commands.js).
// The rest run in the page (see content/actions.js).

export const COMMANDS = [
  // Bindy
  { name: "palette", label: "Command palette", group: "Bindy", hidden: true },
  { name: "toggleBindingMode", label: "Bind a new shortcut", group: "Bindy", keywords: "quick bind add create" },
  { name: "editBinding", label: "Edit bindings", group: "Bindy", keywords: "change delete rename" },
  { name: "keyboardMap", label: "Show the keyboard map", group: "Bindy", keywords: "keys hotkeys shortcuts cheat sheet clashes conflicts help" },
  { name: "toggleBarHidden", label: "Show or hide the bar", group: "Bindy", keywords: "toggle bar" },
  { name: "openSettings", label: "Open settings", group: "Bindy", keywords: "options preferences" },
  { name: "changeTheme", label: "Change theme", group: "Bindy", keywords: "colour color dark" },
  { name: "changeLayout", label: "Change layout", group: "Bindy", keywords: "sidebar bottom bar position" },

  // The page
  { name: "clickHint", label: "Click an element by hint", group: "Page", keywords: "follow link open hints f" },
  { name: "focusInput", label: "Focus the first text field", group: "Page", keywords: "input search type gi" },
  { name: "blur", label: "Leave the text field", group: "Page", keywords: "blur unfocus escape" },
  { name: "scrollDown", label: "Scroll down", group: "Page", keywords: "j" },
  { name: "scrollUp", label: "Scroll up", group: "Page", keywords: "k" },
  { name: "pageDown", label: "Scroll down a page", group: "Page", keywords: "page down" },
  { name: "pageUp", label: "Scroll up a page", group: "Page", keywords: "page up" },
  { name: "scrollToTop", label: "Scroll to top", group: "Page", keywords: "start home gg" },
  { name: "scrollToBottom", label: "Scroll to bottom", group: "Page", keywords: "end G" },
  { name: "copyUrl", label: "Copy page URL", group: "Page", keywords: "link address clipboard" },
  { name: "copyMarkdownLink", label: "Copy page link as Markdown", group: "Page", keywords: "title url clipboard md" },
  { name: "print", label: "Print page", group: "Page", keywords: "pdf" },

  // Navigation
  { name: "goBack", label: "Go back", group: "Navigate", worker: true, keywords: "history previous" },
  { name: "goForward", label: "Go forward", group: "Navigate", worker: true, keywords: "history next" },
  { name: "reload", label: "Reload page", group: "Navigate", worker: true, keywords: "refresh" },
  { name: "hardReload", label: "Reload without cache", group: "Navigate", worker: true, keywords: "hard refresh bypass" },

  // Tabs
  { name: "newTab", label: "New tab", group: "Tabs", worker: true, keywords: "open create" },
  { name: "closeTab", label: "Close tab", group: "Tabs", worker: true, keywords: "remove" },
  { name: "reopenTab", label: "Reopen closed tab", group: "Tabs", worker: true, keywords: "restore undo" },
  { name: "duplicateTab", label: "Duplicate tab", group: "Tabs", worker: true, keywords: "copy clone" },
  { name: "togglePin", label: "Pin or unpin tab", group: "Tabs", worker: true, keywords: "pinned" },
  { name: "toggleMute", label: "Mute or unmute tab", group: "Tabs", worker: true, keywords: "sound audio silence" },
  { name: "nextTab", label: "Next tab", group: "Tabs", worker: true, keywords: "right switch" },
  { name: "previousTab", label: "Previous tab", group: "Tabs", worker: true, keywords: "left switch" },
  { name: "recentTab", label: "Last used tab", group: "Tabs", worker: true, keywords: "recent back switch toggle" },
  { name: "firstTab", label: "First tab", group: "Tabs", worker: true, keywords: "start" },
  { name: "lastTab", label: "Last tab", group: "Tabs", worker: true, keywords: "end" },
  { name: "moveTabLeft", label: "Move tab left", group: "Tabs", worker: true },
  { name: "moveTabRight", label: "Move tab right", group: "Tabs", worker: true },
  { name: "moveTabToNewWindow", label: "Move tab to a new window", group: "Tabs", worker: true, keywords: "detach pop out" },
  { name: "closeOtherTabs", label: "Close other tabs", group: "Tabs", worker: true, keywords: "only" },
  { name: "closeTabsToRight", label: "Close tabs to the right", group: "Tabs", worker: true },
  { name: "closeDuplicateTabs", label: "Close duplicate tabs", group: "Tabs", worker: true, keywords: "dedupe same" },

  // Split view (Chromium 155+: two tabs side by side in one window)
  { name: "splitNewTab", label: "Split with a new tab", group: "Split", worker: true, keywords: "split view side by side pane open" },
  { name: "splitRecentTab", label: "Split with the last used tab", group: "Split", worker: true, keywords: "split view side by side pane recent" },
  { name: "splitOtherSide", label: "Switch to the other side of the split", group: "Split", worker: true, keywords: "split view pane focus" },
  { name: "unsplit", label: "Unsplit tabs", group: "Split", worker: true, keywords: "split view separate side by side" },

  // Windows
  { name: "newWindow", label: "New window", group: "Window", worker: true },
  { name: "newIncognitoWindow", label: "New incognito window", group: "Window", worker: true, keywords: "private" },
  { name: "closeWindow", label: "Close window", group: "Window", worker: true },
  { name: "toggleFullscreen", label: "Toggle full screen", group: "Window", worker: true, keywords: "fullscreen maximise maximize" },

  // Zoom
  { name: "zoomIn", label: "Zoom in", group: "Zoom", worker: true, keywords: "bigger larger" },
  { name: "zoomOut", label: "Zoom out", group: "Zoom", worker: true, keywords: "smaller" },
  { name: "zoomReset", label: "Reset zoom", group: "Zoom", worker: true, keywords: "actual size 100" },
];

const byName = new Map(COMMANDS.map((c) => [c.name, c]));

export const commandOf = (name) => byName.get(name) || null;
export const isWorkerCommand = (name) => byName.get(name)?.worker === true;
export const WORKER_COMMANDS = COMMANDS.filter((c) => c.worker).map((c) => c.name);
