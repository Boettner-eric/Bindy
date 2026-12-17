import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS, WORKER_COMMANDS, commandOf } from "../../src/core/commands.js";
import { fuzzyMatch, rankItems } from "../../src/core/fuzzy.js";
import { actionError, actionLabel } from "../../src/core/schema.js";
import { createBrowserCommands, createRecentTabs, listTabs, nextZoom, switchToTab } from "../../src/worker/commands.js";

test("every command has a unique name and is a valid action", () => {
  assert.equal(new Set(COMMANDS.map((c) => c.name)).size, COMMANDS.length);
  for (const c of COMMANDS) {
    assert.equal(actionError({ type: "builtin", name: c.name }), null, c.name);
    assert.equal(actionLabel({ type: "builtin", name: c.name }), c.label);
  }
  assert.equal(actionError({ type: "builtin", name: "rm -rf" }), "unknown built-in action");
  assert.equal(actionError({ type: "scroll", dy: 300 }), "unknown action type");
});

test("the worker implements exactly the worker commands", () => {
  const impl = Object.keys(createBrowserCommands({}, {})).sort();
  assert.deepEqual(impl, [...WORKER_COMMANDS].sort());
});

test("fuzzy matching prefers word starts and runs", () => {
  assert.equal(fuzzyMatch("xyz", "Close tab"), null);
  assert.deepEqual(fuzzyMatch("ct", "Close tab").positions, [0, 6]);
  assert.deepEqual(fuzzyMatch("clse", "Close tab").positions, [0, 1, 3, 4], "skips inside a word");
  assert.equal(fuzzyMatch("top", "Switch to the other side of the split"), null, "no jumping into the middle of a later word");
  const ranked = rankItems("ct", COMMANDS, { extra: (c) => c.keywords || "" }).map((r) => r.item.label);
  assert.equal(ranked[0], "Close tab");
  assert.equal(rankItems("new tab", COMMANDS)[0].item.label, "New tab");
  assert.equal(rankItems("dup", COMMANDS)[0].item.label, "Duplicate tab");
  // Words match in any order; keywords count at half weight.
  assert.equal(rankItems("tab reopen", COMMANDS)[0].item.label, "Reopen closed tab");
  assert.equal(rankItems("fullscreen", COMMANDS, { extra: (c) => c.keywords || "" })[0].item.label, "Toggle full screen");
  // Keywords match whole words, not letters scattered across them.
  const top = rankItems("top", COMMANDS, { extra: (c) => `${c.group} ${c.keywords || ""}` }).map((r) => r.item.label);
  assert.deepEqual(top, ["Scroll to top"]);
  // Label words can mix with keywords ("tab" is in the label, "restore" a keyword).
  assert.equal(rankItems("restore tab", COMMANDS, { extra: (c) => c.keywords || "" })[0]?.item.label, "Reopen closed tab");
  // An empty query keeps the original order.
  assert.deepEqual(rankItems("", COMMANDS).map((r) => r.item), COMMANDS);
});

test("zoom follows the browser's steps", () => {
  assert.equal(nextZoom(1, 1), 1.1);
  assert.equal(nextZoom(1, -1), 0.9);
  assert.equal(nextZoom(1.05, 1), 1.1);
  assert.equal(nextZoom(5, 1), 5);
  assert.equal(nextZoom(0.25, -1), 0.25);
});

// A small fake of the chrome APIs the commands use.
function fakeChrome(tabs) {
  const calls = [];
  const session = {};
  const api = {
    calls,
    tabs: {
      query: async (q) => tabs.filter((t) => q.windowId === undefined || t.windowId === q.windowId).sort((a, b) => a.index - b.index),
      get: async (id) => {
        const t = tabs.find((x) => x.id === id);
        if (!t) throw new Error("No tab with id: " + id);
        return t;
      },
      highlight: async ({ windowId, tabs: index }) => {
        calls.push(["highlight", windowId, index]);
        if (!tabs.some((t) => t.windowId === windowId && t.index === index)) throw new Error("No tab at index: " + index);
      },
      update: async (id, props) => {
        calls.push(["update", id, props]);
        const t = tabs.find((x) => x.id === id);
        if (!t) throw new Error("No tab with id: " + id);
        return t;
      },
      remove: async (ids) => calls.push(["remove", [].concat(ids).sort()]),
      move: async (id, props) => calls.push(["move", id, props]),
      getZoom: async () => 1,
      setZoom: async (id, z) => calls.push(["zoom", id, z]),
    },
    windows: {
      get: async (id) => ({ id, state: "maximized" }),
      update: async (id, props) => calls.push(["window", id, props]),
    },
    storage: { session: { get: async (k) => ({ [k]: session[k] }), set: async (o) => Object.assign(session, o) } },
  };
  return api;
}

const tab = (id, index, extra = {}) => ({ id, index, windowId: 1, url: `https://x.test/${id}`, incognito: false, ...extra });

test("tab commands", async () => {
  const tabs = [tab(1, 0, { pinned: true }), tab(2, 1), tab(3, 2, { url: "https://x.test/2" }), tab(4, 3), tab(5, 4, { url: "https://x.test/2" })];
  const api = fakeChrome(tabs);
  const recent = createRecentTabs(api);
  const run = createBrowserCommands(api, recent);

  await run.nextTab(tabs[4]);
  await run.previousTab(tabs[0]);
  assert.deepEqual(api.calls.splice(0), [["highlight", 1, 0], ["highlight", 1, 4]], "cycling wraps both ways");

  // Where highlight fails, update switches instead.
  const highlight = api.tabs.highlight;
  api.tabs.highlight = async () => { throw new Error("not here"); };
  await run.lastTab(tabs[0]);
  assert.deepEqual(api.calls.splice(0), [["update", 5, { active: true }]]);
  api.tabs.highlight = highlight;

  await run.moveTabLeft(tabs[0]);
  await run.moveTabRight(tabs[4]);
  await run.moveTabRight(tabs[1]);
  assert.deepEqual(api.calls.splice(0), [["move", 2, { index: 2 }]], "no moving past either end");

  await run.closeOtherTabs(tabs[2]);
  assert.deepEqual(api.calls.splice(0), [["remove", [2, 4, 5]]], "pinned tabs stay");
  await run.closeTabsToRight(tabs[2]);
  assert.deepEqual(api.calls.splice(0), [["remove", [4, 5]]]);
  await run.closeDuplicateTabs(tabs[4]);
  assert.deepEqual(api.calls.splice(0), [["remove", [2, 3]]], "keeps the current tab's copy");

  await run.zoomIn(tabs[1]);
  await run.zoomReset(tabs[1]);
  assert.deepEqual(api.calls.splice(0), [["zoom", 2, 1.1], ["zoom", 2, 0]]);

  await run.toggleFullscreen(tabs[1]);
  assert.deepEqual(api.calls.splice(0), [["window", 1, { state: "fullscreen" }]]);
  api.windows.get = async (id) => ({ id, state: "fullscreen" });
  await run.toggleFullscreen(tabs[1]);
  assert.deepEqual(api.calls.splice(0), [["window", 1, { state: "maximized" }]], "back to the state before");
});

test("last used tab", async () => {
  const tabs = [tab(1, 0), tab(2, 1), tab(3, 2)];
  const api = fakeChrome(tabs);
  const recent = createRecentTabs(api);
  const run = createBrowserCommands(api, recent);
  await run.recentTab(tabs[0]);
  assert.deepEqual(api.calls.splice(0), [], "nothing yet");
  await recent.activated(1, 2);
  await recent.activated(1, 3);
  await recent.activated(1, 1);
  await run.recentTab(tabs[0]);
  assert.deepEqual(api.calls.splice(0), [["highlight", 1, 2]]);
  await recent.activated(1, 99); // since closed
  await run.recentTab(tabs[0]);
  assert.deepEqual(api.calls.splice(0), [], "a closed tab is skipped quietly");
});

test("switching to a tab from the list also focuses its window", async () => {
  const tabs = [tab(1, 0), tab(2, 1), tab(3, 0, { windowId: 2 })];
  const api = fakeChrome(tabs);
  await switchToTab(api, 3);
  assert.deepEqual(api.calls.splice(0), [["highlight", 2, 0], ["window", 2, { focused: true }]]);
});

test("the tab list leaves out the asking tab and the other kind of window", async () => {
  const tabs = [tab(1, 0, { title: "One" }), tab(2, 1, { title: "" }), tab(3, 0, { windowId: 2, incognito: true, title: "Secret" })];
  const list = await listTabs(fakeChrome(tabs), tabs[0]);
  assert.deepEqual(list, [{ id: 2, windowId: 1, title: "https://x.test/2", url: "https://x.test/2" }]);
  assert.ok(commandOf("newTab").worker && !commandOf("copyUrl").worker);
});

// A window of tabs that moves, groups and splits like the browser does.
function splitBrowser(spec) {
  const tabs = spec.map((t, i) => ({ windowId: 1, index: i, pinned: false, groupId: -1, splitViewId: -1, ...t }));
  const calls = [];
  const get = (id) => {
    const t = tabs.find((x) => x.id === id);
    if (!t) throw new Error("No tab with id: " + id);
    return t;
  };
  let nextSplit = 7;
  const api = {
    calls,
    tabs: {
      get: async (id) => ({ ...get(id) }),
      query: async (q) => tabs.filter((t) => t.windowId === q.windowId).sort((a, b) => a.index - b.index).map((t) => ({ ...t })),
      update: async (id, props) => calls.push(["update", id, props]),
      // Like the browser: index is the position once the tab is taken out.
      move: async (id, { windowId, index }) => {
        calls.push(["move", id, windowId, index]);
        const t = get(id);
        const inWindow = (w) => tabs.filter((o) => o !== t && o.windowId === w).sort((a, b) => a.index - b.index);
        inWindow(t.windowId).forEach((o, i) => (o.index = i));
        const dest = inWindow(windowId);
        dest.splice(index, 0, t);
        t.windowId = windowId;
        dest.forEach((o, i) => (o.index = i));
      },
      group: async ({ groupId, tabIds }) => { calls.push(["group", groupId, tabIds]); for (const id of tabIds) get(id).groupId = groupId; },
      ungroup: async (id) => { calls.push(["ungroup", id]); get(id).groupId = -1; },
      createSplit: async (ids) => {
        const [a, b] = ids.map(get);
        if (a.windowId !== b.windowId || Math.abs(a.index - b.index) !== 1 || a.groupId !== b.groupId || a.pinned !== b.pinned) throw new Error("not adjacent");
        calls.push(["split", ids]);
        a.splitViewId = b.splitViewId = nextSplit;
        return nextSplit++;
      },
      unsplit: async (id) => { calls.push(["unsplit", id]); for (const t of tabs) if (t.splitViewId === id) t.splitViewId = -1; },
      create: async (props) => calls.push(["create", props]),
    },
    storage: { session: { get: async () => ({}), set: async () => {} } },
  };
  return { api, tabs, get };
}

test("split view: the other tab is moved beside this one, then split", async () => {
  const { api, get } = splitBrowser([{ id: 1 }, { id: 2 }, { id: 3, groupId: 5 }, { id: 4, groupId: 5 }, { id: 9, windowId: 2, index: 0 }]);
  const { splitWith } = await import("../../src/worker/commands.js");

  await splitWith(api, { id: 4 }, 1); // from the left, into a group
  assert.deepEqual(api.calls.splice(0), [["move", 1, 1, 3], ["group", 5, [1]], ["split", [4, 1]]]);
  assert.equal(get(1).index, get(4).index + 1, "on the right");

  await assert.rejects(splitWith(api, { id: 2 }, 4), /already in a split/);
  await splitWith(api, { id: 2 }, 9); // from another window, out of no group
  assert.deepEqual(api.calls.splice(0), [["move", 9, 1, 1], ["split", [2, 9]]]);

  const run = createBrowserCommands(api, createRecentTabs(api));
  await run.splitOtherSide({ id: 2 });
  await run.unsplit({ id: 2 });
  // This fake has no highlight, so switching falls back to update.
  assert.deepEqual(api.calls.splice(0), [["update", 9, { active: true }], ["unsplit", 8]]);
  await assert.rejects(run.unsplit({ id: 2 }), /isn't in a split/);
  await run.splitNewTab({ id: 2 });
  assert.deepEqual(api.calls.splice(0), [["create", { splitWithTabId: 2 }]]);
});

test("split view: pinned mismatch and browsers without the API", async () => {
  const { api } = splitBrowser([{ id: 1, pinned: true }, { id: 2 }]);
  const { splitWith } = await import("../../src/worker/commands.js");
  await assert.rejects(splitWith(api, { id: 2 }, 1), /pinned/);
  delete api.tabs.createSplit;
  await assert.rejects(splitWith(api, { id: 2 }, 1), /needs Chromium 155/);
  await assert.rejects(createBrowserCommands(api, createRecentTabs(api)).splitNewTab({ id: 2 }), /needs Chromium 155/);
});
