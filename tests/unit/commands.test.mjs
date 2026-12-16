import { test } from "node:test";
import assert from "node:assert/strict";
import { COMMANDS, WORKER_COMMANDS, commandOf } from "../../src/core/commands.js";
import { fuzzyMatch, rankItems } from "../../src/core/fuzzy.js";
import { actionError, actionLabel } from "../../src/core/schema.js";
import { createBrowserCommands, createRecentTabs, listTabs, nextZoom } from "../../src/worker/commands.js";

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
  assert.deepEqual(api.calls.splice(0), [["update", 1, { active: true }], ["update", 5, { active: true }]], "cycling wraps both ways");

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
  assert.deepEqual(api.calls.splice(0), [["update", 3, { active: true }]]);
  await recent.activated(1, 99); // since closed
  await run.recentTab(tabs[0]);
  assert.deepEqual(api.calls.splice(0), [["update", 99, { active: true }]], "a closed tab is skipped quietly");
});

test("the tab list leaves out the asking tab and the other kind of window", async () => {
  const tabs = [tab(1, 0, { title: "One" }), tab(2, 1, { title: "" }), tab(3, 0, { windowId: 2, incognito: true, title: "Secret" })];
  const list = await listTabs(fakeChrome(tabs), tabs[0]);
  assert.deepEqual(list, [{ id: 2, windowId: 1, title: "https://x.test/2", url: "https://x.test/2" }]);
  assert.ok(commandOf("newTab").worker && !commandOf("copyUrl").worker);
});
