import { test } from "node:test";
import assert from "node:assert/strict";
import { createStore } from "../../src/core/store.js";
import { makeBinding } from "../../src/core/schema.js";

function memoryArea(initial = {}) {
  let data = structuredClone(initial);
  return {
    async get(defaults) {
      await new Promise((r) => setTimeout(r, Math.random() * 3)); // interleave like real storage
      const out = {};
      for (const [k, v] of Object.entries(defaults)) out[k] = k in data ? structuredClone(data[k]) : v;
      return out;
    },
    async set(obj) {
      await new Promise((r) => setTimeout(r, Math.random() * 3));
      Object.assign(data, structuredClone(obj));
    },
    dump: () => data,
  };
}

const click = (name, key, scope = "example.com/", extra = {}) =>
  makeBinding({ name, hotkey: { code: `Key${key.toUpperCase()}`, mods: [], key }, scope, action: { type: "click", selector: `#${name}` }, ...extra });

test("first write migrates v1 data and leaves it as a backup", async () => {
  const area = memoryArea({ bindings: { "/": [{ hotkey: "q", type: "hint", name: "old" }] } });
  const store = createStore(area);
  const res = await store.apply({ op: "put", binding: click("new", "n") });
  assert.equal(res.ok, true);
  const d = area.dump();
  assert.equal(d.schemaVersion, 2);
  assert.deepEqual(Object.values(d.bindingsV2).map((b) => b.name).sort(), ["new", "old"]);
  assert.equal(d.bindings["/"][0].name, "old");
});

test("concurrent writes from many tabs are all kept (B4)", async () => {
  const area = memoryArea({ schemaVersion: 2 });
  const store = createStore(area);
  const writes = "abcdefghijklmnopqrst".split("").map((k) => store.apply({ op: "put", binding: click(k, k) }));
  const results = await Promise.all(writes);
  assert.ok(results.every((r) => r.ok));
  assert.equal(Object.keys(area.dump().bindingsV2).length, 20);
});

test("deleting one of two bindings on the same key deletes only that one (B3)", async () => {
  const area = memoryArea({ schemaVersion: 2 });
  const store = createStore(area);
  const a = click("first", "s");
  const b = click("second", "s");
  await store.apply({ op: "put", binding: a });
  await store.apply({ op: "put", binding: b });
  await store.apply({ op: "delete", id: a.id });
  assert.deepEqual(Object.values(area.dump().bindingsV2).map((x) => x.name), ["second"]);
});

test("clashes are reported but saved", async () => {
  const area = memoryArea({ schemaVersion: 2 });
  const store = createStore(area);
  await store.apply({ op: "put", binding: click("site", "s", "example.com/") });
  const res = await store.apply({ op: "put", binding: click("page", "s", "example.com/watch") });
  assert.equal(res.ok, true);
  assert.deepEqual(res.conflicts.map((c) => c.name), ["site"]);
  const other = await store.apply({ op: "put", binding: click("elsewhere", "s", "other.com/") });
  assert.deepEqual(other.conflicts, []);
  const builtin = await store.apply({ op: "put", binding: makeBinding({ name: "mine", hotkey: { code: "KeyB", mods: ["ctrl"], key: "b" }, scope: "/", action: { type: "hint" } }) });
  assert.deepEqual(builtin.conflicts.map((c) => c.id), ["default:toggleBindingMode"]);
  assert.equal(Object.keys(area.dump().bindingsV2).length, 4);
});

test("invalid bindings are refused (B2)", async () => {
  const area = memoryArea({ schemaVersion: 2 });
  const store = createStore(area);
  const bad = { ...click("x", "x"), action: { type: "toggle", selector: "#a" } };
  const res = await store.apply({ op: "put", binding: bad });
  assert.equal(res.ok, false);
  assert.match(res.error, /second element/);
  const proto = await store.apply({ op: "put", binding: { ...click("y", "y"), id: "__proto__" } });
  assert.equal(proto.ok, false);
  assert.deepEqual(area.dump().bindingsV2 ?? {}, {});
  assert.equal((await store.apply({ op: "nope" })).ok, false);
});

test("auto-click toggles and default overrides", async () => {
  const area = memoryArea({ schemaVersion: 2 });
  const store = createStore(area);
  const auto = makeBinding({ name: "auto", hotkey: { code: "KeyA", mods: [], key: "a" }, scope: "/", action: { type: "autoClick", selector: "#ad", active: false } });
  await store.apply({ op: "put", binding: auto });
  assert.equal((await store.apply({ op: "toggleAuto", id: auto.id })).active, true);
  assert.equal(area.dump().bindingsV2[auto.id].action.active, true);

  assert.equal((await store.apply({ op: "setDefault", name: "focusBar", patch: { hotkey: { code: "KeyJ", mods: ["alt"], key: "j" } } })).ok, true);
  assert.equal((await store.apply({ op: "setDefault", name: "focusBar", patch: { action: {} } })).ok, false);
  assert.equal((await store.apply({ op: "setDefault", name: "__proto__", patch: {} })).ok, false);
  assert.deepEqual(area.dump().defaultsV2, { focusBar: { hotkey: { code: "KeyJ", mods: ["alt"], key: "j" } } });
  await store.apply({ op: "resetDefault", name: "focusBar" });
  assert.deepEqual(area.dump().defaultsV2, {});
});

test("a problem note clears once the binding is edited", async () => {
  const area = memoryArea({ bindings: { "/": [{ hotkey: "ctrl+é", type: "hint", name: "accent" }] } });
  const store = createStore(area);
  await store.migrate();
  const [b] = Object.values(area.dump().bindingsV2);
  assert.ok(b.problem);
  await store.apply({ op: "put", binding: { ...b } });
  assert.ok(area.dump().bindingsV2[b.id].problem, "unchanged save keeps the note");
  await store.apply({ op: "put", binding: { ...b, hotkey: { code: "Digit2", mods: ["ctrl"], key: "é" } } });
  assert.equal(area.dump().bindingsV2[b.id].problem, undefined);
});

test("import merges a v1 dump or a v2 export, skipping what's already there", async () => {
  const area = memoryArea({ schemaVersion: 2 });
  const store = createStore(area);
  const v1 = { bindings: { "/": [
    { hotkey: "x", type: "click", selector: "#x", name: "x", mode: "pinned" },
    { hotkey: "ctrl+k", type: "focusBar", builtin: true },
  ] } };
  const first = await store.apply({ op: "import", data: v1 });
  assert.deepEqual([first.ok, first.added, first.skipped], [true, 1, 0]);
  assert.deepEqual(area.dump().defaultsV2.focusBar.hotkey, { code: "KeyK", mods: ["ctrl"], key: "k" });

  const again = await store.apply({ op: "import", data: v1 });
  assert.deepEqual([again.added, again.skipped], [0, 1]);

  const exported = { bindy: "backup", schemaVersion: 2, bindingsV2: {
    b_aaaa1111: click("y", "y"),
    b_bbbb2222: { id: "b_bbbb2222", name: "broken", hotkey: { code: "KeyQ", mods: [], key: "q" }, trigger: "direct", show: "always", scope: "/", action: { type: "nope" }, enabled: true },
  } };
  const v2 = await store.apply({ op: "import", data: exported });
  assert.deepEqual([v2.added, v2.skipped, v2.invalid], [1, 0, 1]);
  assert.equal(Object.keys(area.dump().bindingsV2).length, 2);
  assert.equal((await store.apply({ op: "import", data: { hello: 1 } })).ok, false);
});
