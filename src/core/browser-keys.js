// The browser's own shortcuts, for the keyboard map and the clash check when
// a key is bound. These are Chrome's; Dia and Arc add some of their own.
//
// Most of them a page can take over: Bindy sees the key first and, if a
// binding uses it, the browser never acts. "Reserved" ones never reach the
// page at all (Chrome keeps new tab, close tab, new window, reopen tab,
// switch tab and quit), so a binding on one of them can't fire.
//
// Text editing keys only matter in text fields. Bindy ignores plain keys
// there, but a binding with ctrl, alt or meta still fires and takes over.

import { MOD_ORDER, codeForChar, labelForCode } from "./hotkey.js";

const R = { reserved: true };
const range = (n, fn) => Array.from({ length: n }, (_, i) => fn(i + 1));

const MAC_BROWSER = [
  ["meta+t", "New tab", R],
  ["meta+n", "New window", R],
  ["meta+shift+n", "New incognito window", R],
  ["meta+w", "Close tab", R],
  ["meta+shift+w", "Close window", R],
  ["meta+shift+t", "Reopen closed tab", R],
  ["meta+q", "Quit", R],
  ["ctrl+Tab", "Next tab", R],
  ["ctrl+shift+Tab", "Previous tab", R],
  ["meta+alt+ArrowRight", "Next tab", R],
  ["meta+alt+ArrowLeft", "Previous tab", R],
  ["meta+shift+]", "Next tab", R],
  ["meta+shift+[", "Previous tab", R],
  ...range(8, (n) => [`meta+${n}`, `Go to tab ${n}`]),
  ["meta+9", "Go to the last tab"],
  ["meta+[", "Back"],
  ["meta+]", "Forward"],
  ["meta+ArrowLeft", "Back"],
  ["meta+ArrowRight", "Forward"],
  ["meta+l", "Focus the address bar"],
  ["meta+alt+f", "Search from the address bar"],
  ["meta+r", "Reload"],
  ["meta+shift+r", "Reload without the cache"],
  ["meta+d", "Bookmark this page"],
  ["meta+shift+d", "Bookmark all tabs"],
  ["meta+f", "Find in page"],
  ["meta+g", "Find next"],
  ["meta+shift+g", "Find previous"],
  ["meta+e", "Find the selected text"],
  ["meta+p", "Print"],
  ["meta+s", "Save page"],
  ["meta+o", "Open a file"],
  ["meta+y", "History"],
  ["meta+shift+j", "Downloads"],
  ["meta+shift+b", "Show or hide the bookmarks bar"],
  ["meta+alt+b", "Bookmark manager"],
  ["meta+,", "Settings"],
  ["meta+shift+a", "Search tabs"],
  ["meta+alt+i", "Developer tools"],
  ["meta+alt+j", "JavaScript console"],
  ["meta+alt+c", "Inspect an element"],
  ["meta+alt+u", "View source"],
  ["meta+=", "Zoom in"],
  ["meta+-", "Zoom out"],
  ["meta+0", "Reset zoom"],
  ["ctrl+meta+f", "Full screen"],
  ["meta+shift+Backspace", "Clear browsing data"],
  ["meta+m", "Minimise the window"],
  ["meta+h", "Hide the browser"],
  ["Space", "Scroll down"],
  ["shift+Space", "Scroll up"],
  ["Tab", "Next link or field"],
  ["shift+Tab", "Previous link or field"],
];

const MAC_TEXT = [
  ["meta+a", "Select all"],
  ["meta+c", "Copy"],
  ["meta+x", "Cut"],
  ["meta+v", "Paste"],
  ["meta+z", "Undo"],
  ["meta+shift+z", "Redo"],
  ["meta+b", "Bold"],
  ["meta+i", "Italic"],
  ["meta+u", "Underline"],
  ["meta+ArrowLeft", "Start of the line"],
  ["meta+ArrowRight", "End of the line"],
  ["meta+ArrowUp", "Start of the text"],
  ["meta+ArrowDown", "End of the text"],
  ["alt+ArrowLeft", "Previous word"],
  ["alt+ArrowRight", "Next word"],
  ["alt+Backspace", "Delete a word"],
  ["meta+Backspace", "Delete to the line start"],
  ["ctrl+a", "Start of the line"],
  ["ctrl+e", "End of the line"],
  ["ctrl+f", "Forward a character"],
  ["ctrl+b", "Back a character"],
  ["ctrl+n", "Next line"],
  ["ctrl+p", "Previous line"],
  ["ctrl+d", "Delete forward"],
  ["ctrl+h", "Delete back"],
  ["ctrl+k", "Delete to the line end"],
  ["ctrl+t", "Swap two characters"],
];

const OTHER_BROWSER = [
  ["ctrl+t", "New tab", R],
  ["ctrl+n", "New window", R],
  ["ctrl+shift+n", "New incognito window", R],
  ["ctrl+w", "Close tab", R],
  ["ctrl+F4", "Close tab", R],
  ["ctrl+shift+w", "Close window", R],
  ["ctrl+shift+t", "Reopen closed tab", R],
  ["ctrl+Tab", "Next tab", R],
  ["ctrl+PageDown", "Next tab", R],
  ["ctrl+shift+Tab", "Previous tab", R],
  ["ctrl+PageUp", "Previous tab", R],
  ...range(8, (n) => [`ctrl+${n}`, `Go to tab ${n}`]),
  ["ctrl+9", "Go to the last tab"],
  ["alt+ArrowLeft", "Back"],
  ["alt+ArrowRight", "Forward"],
  ["alt+Home", "Home page"],
  ["ctrl+l", "Focus the address bar"],
  ["alt+d", "Focus the address bar"],
  ["F6", "Focus the address bar"],
  ["ctrl+k", "Search from the address bar"],
  ["ctrl+e", "Search from the address bar"],
  ["ctrl+r", "Reload"],
  ["F5", "Reload"],
  ["ctrl+shift+r", "Reload without the cache"],
  ["shift+F5", "Reload without the cache"],
  ["ctrl+d", "Bookmark this page"],
  ["ctrl+shift+d", "Bookmark all tabs"],
  ["ctrl+f", "Find in page"],
  ["F3", "Find next"],
  ["ctrl+g", "Find next"],
  ["ctrl+shift+g", "Find previous"],
  ["ctrl+p", "Print"],
  ["ctrl+s", "Save page"],
  ["ctrl+o", "Open a file"],
  ["ctrl+h", "History"],
  ["ctrl+j", "Downloads"],
  ["ctrl+shift+b", "Show or hide the bookmarks bar"],
  ["ctrl+shift+o", "Bookmark manager"],
  ["ctrl+shift+a", "Search tabs"],
  ["ctrl+shift+i", "Developer tools"],
  ["F12", "Developer tools"],
  ["ctrl+shift+j", "JavaScript console"],
  ["ctrl+shift+c", "Inspect an element"],
  ["ctrl+u", "View source"],
  ["ctrl+=", "Zoom in"],
  ["ctrl+-", "Zoom out"],
  ["ctrl+0", "Reset zoom"],
  ["F11", "Full screen"],
  ["ctrl+shift+Delete", "Clear browsing data"],
  ["alt+f", "Browser menu"],
  ["alt+e", "Browser menu"],
  ["shift+Escape", "Task manager"],
  ["F1", "Help"],
  ["Space", "Scroll down"],
  ["shift+Space", "Scroll up"],
  ["Tab", "Next link or field"],
  ["shift+Tab", "Previous link or field"],
];

const OTHER_TEXT = [
  ["ctrl+a", "Select all"],
  ["ctrl+c", "Copy"],
  ["ctrl+x", "Cut"],
  ["ctrl+v", "Paste"],
  ["ctrl+shift+v", "Paste as plain text"],
  ["ctrl+z", "Undo"],
  ["ctrl+y", "Redo"],
  ["ctrl+shift+z", "Redo"],
  ["ctrl+b", "Bold"],
  ["ctrl+i", "Italic"],
  ["ctrl+u", "Underline"],
  ["ctrl+ArrowLeft", "Previous word"],
  ["ctrl+ArrowRight", "Next word"],
  ["ctrl+Backspace", "Delete a word"],
  ["ctrl+Home", "Start of the text"],
  ["ctrl+End", "End of the text"],
];

// "meta+shift+t" → { code: "KeyT", mods: ["meta", "shift"], key: "t" }. The
// last part is a character typed on a US layout, or a key code.
export function parseKeySpec(spec) {
  const parts = spec.split("+");
  const last = parts.pop();
  const code = last.length === 1 ? codeForChar(last) : last;
  return { code, mods: MOD_ORDER.filter((m) => parts.includes(m)), key: labelForCode(code) || last.toLowerCase() };
}

export function platformOf(nav) {
  const p = nav?.userAgentData?.platform || nav?.platform || "";
  return /mac|iphone|ipad/i.test(p) ? "mac" : "other";
}

const parse = (kind) => ([spec, name, flags]) => ({ hotkey: parseKeySpec(spec), name, kind, reserved: !!flags?.reserved });

// [{ hotkey, name, kind: "browser" | "text", reserved }]
export function browserKeys(platform) {
  return platform === "mac"
    ? [...MAC_BROWSER.map(parse("browser")), ...MAC_TEXT.map(parse("text"))]
    : [...OTHER_BROWSER.map(parse("browser")), ...OTHER_TEXT.map(parse("text"))];
}
