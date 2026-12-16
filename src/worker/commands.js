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

export function createBrowserCommands(api, recent) {
  const tabsIn = (windowId) => api.tabs.query({ windowId });
  const activate = (tab) => (tab ? api.tabs.update(tab.id, { active: true }) : undefined);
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
      try {
        await api.tabs.update(id, { active: true });
      } catch {
        // Closed since; nothing to go back to.
      }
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
  const tab = await api.tabs.update(tabId, { active: true });
  await api.windows.update(tab.windowId, { focused: true });
}
