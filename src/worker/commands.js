// Browser commands, run by the service worker for the tab that asked. `api`
// is the chrome namespace (a fake one in tests). Each command gets the
// sender's tab and resolves when it's done.

// Chrome's own zoom steps.
export const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];

export function nextZoom(current, direction) {
  if (direction > 0) return ZOOM_STEPS.find((z) => z > current + 0.001) ?? ZOOM_STEPS.at(-1);
  return [...ZOOM_STEPS].reverse().find((z) => z < current - 0.001) ?? ZOOM_STEPS[0];
}

// The most recently used tabs per window, newest first, so "last used tab"
// can go back. Kept in session storage: the worker may sleep in between.
export function createRecentTabs(api, key = "recentTabs") {
  const area = api.storage.session;
  async function read() {
    return (await area.get(key))[key] || {};
  }
  return {
    async activated(windowId, tabId) {
      const all = await read();
      const list = (all[windowId] || []).filter((id) => id !== tabId);
      all[windowId] = [tabId, ...list].slice(0, 10);
      await area.set({ [key]: all });
    },
    async previous(windowId, currentTabId) {
      return ((await read())[windowId] || []).find((id) => id !== currentTabId) ?? null;
    },
  };
}

const NO_SPLIT = "this browser has no split view for extensions (needs Chromium 155 or newer)";
const inSplit = (tab) => tab.splitViewId !== undefined && tab.splitViewId !== -1;
export const canSplit = (api) => typeof api.tabs?.createSplit === "function";

// Put another tab beside this one in a split view. The browser wants the
// two side by side, in the same window and group, and pinned alike, so the
// other tab is moved to the right of this one first.
export async function splitWith(api, tabRef, otherId) {
  if (!canSplit(api)) throw new Error(NO_SPLIT);
  const tab = await api.tabs.get(tabRef.id);
  let other = await api.tabs.get(otherId);
  if (other.id === tab.id) throw new Error("pick another tab");
  if (inSplit(tab) || inSplit(other)) throw new Error("one of the tabs is already in a split view");
  if (!!tab.pinned !== !!other.pinned) throw new Error("a pinned tab can only be split with another pinned tab");
  const sameWindow = other.windowId === tab.windowId;
  if (!sameWindow || Math.abs(other.index - tab.index) !== 1) {
    // Taking it out of the same window first shifts this tab left by one.
    const index = sameWindow && other.index < tab.index ? tab.index : tab.index + 1;
    await api.tabs.move(other.id, { windowId: tab.windowId, index });
    other = await api.tabs.get(other.id);
  }
  const group = tab.groupId ?? -1;
  if ((other.groupId ?? -1) !== group) {
    if (group === -1) await api.tabs.ungroup(other.id);
    else await api.tabs.group({ groupId: group, tabIds: [other.id] });
  }
  return api.tabs.createSplit([tab.id, other.id]);
}

async function splitOf(api, tabRef) {
  const tab = await api.tabs.get(tabRef.id);
  if (!inSplit(tab)) throw new Error("this tab isn't in a split view");
  return tab;
}

// Switch to a tab. Dia accepts tabs.update({ active: true }) from an
// extension but doesn't switch; it does follow tabs.highlight, which Chrome
// treats the same way. update stays as the fallback.
export async function activateTab(api, tab) {
  if (typeof api.tabs.highlight === "function") {
    try {
      await api.tabs.highlight({ windowId: tab.windowId, tabs: tab.index });
      return;
    } catch {
      // Try update instead.
    }
  }
  await api.tabs.update(tab.id, { active: true });
}

export function createBrowserCommands(api, recent) {
  const tabsIn = (windowId) => api.tabs.query({ windowId });
  const activate = (tab) => (tab ? activateTab(api, tab) : undefined);
  const removeAll = (tabs) => (tabs.length ? api.tabs.remove(tabs.map((t) => t.id)) : undefined);

  async function cycle(tab, step) {
    const tabs = await tabsIn(tab.windowId);
    const i = tabs.findIndex((t) => t.id === tab.id);
    return activate(tabs[(i + step + tabs.length) % tabs.length]);
  }

  async function move(tab, step) {
    const tabs = await tabsIn(tab.windowId);
    const index = tab.index + step;
    if (index < 0 || index >= tabs.length) return;
    return api.tabs.move(tab.id, { index });
  }

  async function zoom(tab, direction) {
    const current = await api.tabs.getZoom(tab.id);
    return api.tabs.setZoom(tab.id, direction === 0 ? 0 : nextZoom(current, direction));
  }

  // Window state before full screen, to go back to it.
  const beforeFullscreen = new Map();

  return {
    goBack: (tab) => api.tabs.goBack(tab.id),
    goForward: (tab) => api.tabs.goForward(tab.id),
    reload: (tab) => api.tabs.reload(tab.id),
    hardReload: (tab) => api.tabs.reload(tab.id, { bypassCache: true }),

    newTab: (tab) => api.tabs.create({ windowId: tab.windowId }),
    closeTab: (tab) => api.tabs.remove(tab.id),
    reopenTab: () => api.sessions.restore(),
    duplicateTab: (tab) => api.tabs.duplicate(tab.id),
    togglePin: (tab) => api.tabs.update(tab.id, { pinned: !tab.pinned }),
    toggleMute: (tab) => api.tabs.update(tab.id, { muted: !tab.mutedInfo?.muted }),
    nextTab: (tab) => cycle(tab, 1),
    previousTab: (tab) => cycle(tab, -1),
    async recentTab(tab) {
      const id = await recent.previous(tab.windowId, tab.id);
      if (id === null) return;
      let other;
      try {
        other = await api.tabs.get(id);
      } catch {
        return; // closed since; nothing to go back to
      }
      await activateTab(api, other);
    },
    firstTab: async (tab) => activate((await tabsIn(tab.windowId))[0]),
    lastTab: async (tab) => activate((await tabsIn(tab.windowId)).at(-1)),
    moveTabLeft: (tab) => move(tab, -1),
    moveTabRight: (tab) => move(tab, 1),
    moveTabToNewWindow: (tab) => api.windows.create({ tabId: tab.id }),
    // Pinned tabs stay, as in the browser's own menu.
    closeOtherTabs: async (tab) => removeAll((await tabsIn(tab.windowId)).filter((t) => t.id !== tab.id && !t.pinned)),
    closeTabsToRight: async (tab) => removeAll((await tabsIn(tab.windowId)).filter((t) => t.index > tab.index && !t.pinned)),
    // Keeps this tab, pinned tabs, and otherwise the leftmost copy.
    async closeDuplicateTabs(tab) {
      const tabs = await tabsIn(tab.windowId);
      const keep = (t) => t.id === tab.id || t.pinned;
      const seen = new Set(tabs.filter(keep).map((t) => t.url));
      const extra = [];
      for (const t of tabs) {
        if (keep(t) || !t.url) continue;
        if (seen.has(t.url)) extra.push(t);
        else seen.add(t.url);
      }
      return removeAll(extra);
    },

    async splitNewTab(tab) {
      if (!canSplit(api)) throw new Error(NO_SPLIT);
      if (inSplit(await api.tabs.get(tab.id))) throw new Error("this tab is already in a split view");
      return api.tabs.create({ splitWithTabId: tab.id });
    },
    async splitRecentTab(tab) {
      const id = await recent.previous(tab.windowId, tab.id);
      if (id === null) throw new Error("no other tab used recently in this window");
      return splitWith(api, tab, id);
    },
    async splitOtherSide(tabRef) {
      const tab = await splitOf(api, tabRef);
      const other = (await tabsIn(tab.windowId)).find((t) => t.splitViewId === tab.splitViewId && t.id !== tab.id);
      return activate(other);
    },
    async unsplit(tabRef) {
      const tab = await splitOf(api, tabRef);
      if (typeof api.tabs.unsplit !== "function") throw new Error(NO_SPLIT);
      return api.tabs.unsplit(tab.splitViewId);
    },

    newWindow: () => api.windows.create({}),
    newIncognitoWindow: () => api.windows.create({ incognito: true }),
    closeWindow: (tab) => api.windows.remove(tab.windowId),
    async toggleFullscreen(tab) {
      const win = await api.windows.get(tab.windowId);
      if (win.state === "fullscreen") {
        const state = beforeFullscreen.get(win.id) || "normal";
        beforeFullscreen.delete(win.id);
        return api.windows.update(win.id, { state });
      }
      beforeFullscreen.set(win.id, win.state);
      return api.windows.update(win.id, { state: "fullscreen" });
    },

    zoomIn: (tab) => zoom(tab, 1),
    zoomOut: (tab) => zoom(tab, -1),
    zoomReset: (tab) => zoom(tab, 0),
  };
}

// Open tabs for the palette's tab switcher: the sender's own kind of window
// only (no incognito tabs in a normal window's list, or the reverse).
export async function listTabs(api, sender) {
  const tabs = await api.tabs.query({});
  return tabs
    .filter((t) => t.incognito === sender.incognito && t.id !== sender.id)
    .map((t) => ({ id: t.id, windowId: t.windowId, title: t.title || t.url || "Untitled", url: t.url || "" }));
}

export async function switchToTab(api, tabId) {
  const tab = await api.tabs.get(tabId);
  await activateTab(api, tab);
  await api.windows.update(tab.windowId, { focused: true });
}
