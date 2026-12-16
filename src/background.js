// Bindy's service worker.
//
// It is the only channel between the frames of a tab. Content scripts in
// different frames can't message each other directly, and page scripts can't
// reach chrome.runtime at all, so nothing relayed here can be forged or read
// by a website. Child frames may only talk to the top frame; only the top
// frame may tell child frames to act.
//
// It is also the only writer of bindings (see core/store.js), and runs the
// browser commands (tabs, windows) for the top frame of a tab.

import { isWorkerCommand } from "./core/commands.js";
import { createStore } from "./core/store.js";
import { canSplit, createBrowserCommands, createRecentTabs, listTabs, splitWith, switchToTab } from "./worker/commands.js";

const store = createStore(chrome.storage.local);
const recentTabs = createRecentTabs(chrome);
const browserCommands = createBrowserCommands(chrome, recentTabs);

chrome.tabs.onActivated.addListener(({ tabId, windowId }) => {
  recentTabs.activated(windowId, tabId).catch(() => {});
});

// Resolves to { ok } or { ok: false, error }.
async function attempt(run) {
  try {
    await run();
    return { ok: true };
  } catch (e) {
    return { ok: false, error: String(e?.message || e) };
  }
}

// The leader as a browser shortcut, if the user assigned one in
// chrome://extensions/shortcuts. Pages can't block it, and it works with
// focus in any frame or field.
chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "open-layer") return;
  const tabId = tab?.id ?? (await chrome.tabs.query({ active: true, currentWindow: true }))[0]?.id;
  if (tabId !== undefined) chrome.tabs.sendMessage(tabId, { type: "bindy-leader" }, { frameId: 0 }).catch(() => {});
});

function toTopFrame(tabId, msg) {
  return chrome.tabs.sendMessage(tabId, msg, { frameId: 0 });
}

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return;
  // Only Bindy's own content scripts and pages can reach this listener, but
  // say so explicitly in case externally_connectable is ever added.
  if (sender.id !== chrome.runtime.id) return;

  if (msg.type === "bindy-open-settings") {
    chrome.runtime.openOptionsPage();
    return;
  }

  if (msg.type === "bindy-store") {
    store.apply(msg).then(sendResponse);
    return true;
  }

  const tabId = sender.tab?.id;
  if (tabId === undefined) return;
  const fromTop = sender.frameId === 0;

  switch (msg.type) {
    // Top frame -> worker: a browser command for this tab, and the tab
    // switcher's list. Child frames ask the top frame, never the worker.
    case "bindy-command":
      if (!fromTop || !isWorkerCommand(msg.name)) return;
      attempt(() => browserCommands[msg.name](sender.tab)).then(sendResponse);
      return true;

    case "bindy-list-tabs":
      if (!fromTop) return;
      listTabs(chrome, sender.tab).then(
        (tabs) => sendResponse({ tabs, canSplit: canSplit(chrome) }),
        () => sendResponse({ tabs: [], canSplit: false }),
      );
      return true;

    // Switch to, or split this tab with, a tab from that list (and only one
    // it was allowed to list).
    case "bindy-switch-tab":
    case "bindy-split-tab":
      if (!fromTop || !Number.isInteger(msg.tabId)) return;
      attempt(async () => {
        if (!(await listTabs(chrome, sender.tab)).some((t) => t.id === msg.tabId)) throw new Error("that tab is gone");
        if (msg.type === "bindy-switch-tab") await switchToTab(chrome, msg.tabId);
        else await splitWith(chrome, sender.tab, msg.tabId);
      }).then(sendResponse);
      return true;

    // Child frame -> top frame, tagged with the frame it really came from.
    case "bindy-key":
    case "bindy-picked":
    case "bindy-hello-ack":
      if (fromTop) return;
      toTopFrame(tabId, { ...msg, frameId: sender.frameId }).catch(() => {});
      return;

    // Child frame asks the top frame which hotkeys are live on this page.
    case "bindy-get-keys":
      if (fromTop) return;
      toTopFrame(tabId, { type: "bindy-get-keys" }).then(
        (keys) => sendResponse(keys ?? null),
        () => sendResponse(null),
      );
      return true;

    // Top frame -> one child frame. Responds with whether it was delivered.
    case "bindy-dispatch":
      if (!fromTop || !Number.isInteger(msg.frameId) || msg.frameId === 0) return;
      chrome.tabs.sendMessage(tabId, msg, { frameId: msg.frameId }).then(
        () => sendResponse(true),
        () => sendResponse(false),
      );
      return true;

    // Top frame -> every frame in the tab.
    case "bindy-bind-mode":
    case "bindy-keys":
    case "bindy-forward-all":
      if (!fromTop) return;
      chrome.tabs.sendMessage(tabId, msg).catch(() => {});
      return;
  }
});
