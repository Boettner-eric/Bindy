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

test("concurrent writes from many tabs are all kept (B4)", async () => {
  const area = memoryArea();
  const store = createStore(area);
  const writes = "abcdefghijklmnopqrst".split("").map((k) => store.apply({ op: "put", binding: click(k, k) }));
  const results = await Promise.all(writes);
  assert.ok(results.every((r) => r.ok));
  assert.equal(Object.keys(area.dump().bindings).length, 20);
});

test("deleting one of two bindings on the same key deletes only that one (B3)", async () => {
  const area = memoryArea();
  const store = createStore(area);
  const a = click("first", "s");
  const b = click("second", "s");
  await store.apply({ op: "put", binding: a });
  await store.apply({ op: "put", binding: b });
  await store.apply({ op: "delete", id: a.id });
  assert.deepEqual(Object.values(area.dump().bindings).map((x) => x.name), ["second"]);
});

test("clashes are reported but saved", async () => {
  const area = memoryArea();
  const store = createStore(area);
  await store.apply({ op: "put", binding: click("site", "s", "example.com/") });
  const res = await store.apply({ op: "put", binding: click("page", "s", "example.com/watch") });
  assert.equal(res.ok, true);
  assert.deepEqual(res.conflicts.map((c) => c.name), ["site"]);
  const other = await store.apply({ op: "put", binding: click("elsewhere", "s", "other.com/") });
  assert.deepEqual(other.conflicts, []);
  // Clashes count only within the same trigger: "b" in the layer is "bind".
  const direct = await store.apply({ op: "put", binding: makeBinding({ name: "mine", hotkey: { code: "KeyB", mods: [], key: "b" }, scope: "/", action: { type: "hint" } }) });
  assert.deepEqual(direct.conflicts, []);
  const layer = await store.apply({ op: "put", binding: makeBinding({ name: "mine too", hotkey: { code: "KeyB", mods: [], key: "b" }, trigger: "leader", scope: "/", action: { type: "hint" } }) });
  assert.deepEqual(layer.conflicts.map((c) => c.id), ["default:toggleBindingMode"]);
  assert.equal(Object.keys(area.dump().bindings).length, 5);
});

test("invalid bindings are refused (B2)", async () => {
  const area = memoryArea();
  const store = createStore(area);
  const bad = { ...click("x", "x"), action: { type: "toggle", selector: "#a" } };
  const res = await store.apply({ op: "put", binding: bad });
  assert.equal(res.ok, false);
  assert.match(res.error, /second element/);
  const proto = await store.apply({ op: "put", binding: { ...click("y", "y"), id: "__proto__" } });
  assert.equal(proto.ok, false);
  assert.deepEqual(area.dump().bindings ?? {}, {});
  assert.equal((await store.apply({ op: "nope" })).ok, false);
});

test("auto-click toggles and default overrides", async () => {
  const area = memoryArea();
  const store = createStore(area);
  const auto = makeBinding({ name: "auto", hotkey: { code: "KeyA", mods: [], key: "a" }, scope: "/", action: { type: "autoClick", selector: "#ad", active: false } });
  await store.apply({ op: "put", binding: auto });
  assert.equal((await store.apply({ op: "toggleAuto", id: auto.id })).active, true);
  assert.equal(area.dump().bindings[auto.id].action.active, true);

  assert.equal((await store.apply({ op: "setDefault", name: "leader", patch: { hotkey: { code: "KeyJ", mods: ["alt"], key: "j" } } })).ok, true);
  assert.equal((await store.apply({ op: "setDefault", name: "editBinding", patch: { action: {} } })).ok, false);
  // The leader must stay reachable.
  assert.equal((await store.apply({ op: "setDefault", name: "leader", patch: { trigger: "leader" } })).ok, false);
  assert.equal((await store.apply({ op: "setDefault", name: "leader", patch: { enabled: false } })).ok, false);
  assert.equal((await store.apply({ op: "setDefault", name: "editBinding", patch: { enabled: false } })).ok, true);
  await store.apply({ op: "resetDefault", name: "editBinding" });
  assert.equal((await store.apply({ op: "setDefault", name: "__proto__", patch: {} })).ok, false);
  assert.deepEqual(area.dump().defaultOverrides, { leader: { hotkey: { code: "KeyJ", mods: ["alt"], key: "j" } } });
  await store.apply({ op: "resetDefault", name: "leader" });
  assert.deepEqual(area.dump().defaultOverrides, {});
});

test("import merges an export, skipping what's already there", async () => {
  const area = memoryArea();
  const store = createStore(area);
  const exported = {
    bindy: "export",
    bindings: {
      b_aaaa1111: click("x", "x"),
      b_bbbb2222: { id: "b_bbbb2222", name: "broken", hotkey: { code: "KeyQ", mods: [], key: "q" }, trigger: "direct", show: "always", scope: "/", action: { type: "nope" }, enabled: true },
    },
    defaultOverrides: { leader: { hotkey: { code: "KeyK", mods: ["ctrl"], key: "k" } }, notABuiltin: { enabled: false } },
  };
  const first = await store.apply({ op: "import", data: exported });
  assert.deepEqual([first.ok, first.added, first.skipped, first.invalid], [true, 1, 0, 1]);
  assert.deepEqual(area.dump().defaultOverrides, { leader: { hotkey: { code: "KeyK", mods: ["ctrl"], key: "k" } } });
  assert.notEqual(Object.keys(area.dump().bindings)[0], "b_aaaa1111", "imported bindings get new ids");

  const again = await store.apply({ op: "import", data: exported });
  assert.deepEqual([again.added, again.skipped], [0, 1]);
  assert.equal(Object.keys(area.dump().bindings).length, 1);
  assert.equal((await store.apply({ op: "import", data: { hello: 1 } })).ok, false);
});

test("malformed entries in storage are ignored, not served", async () => {
  const area = memoryArea({ bindings: { "/": [{ hotkey: "x" }], b_good0001: click("ok", "o", "/", { id: "b_good0001" }) } });
  const store = createStore(area);
  await store.apply({ op: "put", binding: click("new", "n") });
  assert.deepEqual(Object.values(area.dump().bindings).map((b) => b.name).sort(), ["new", "ok"]);
});
