// The single writer for bindings, run by the service worker. Content scripts
// and the settings page send it operations; it applies them one at a time, so
// concurrent edits from several tabs can't overwrite each other.
//
// `area` is chrome.storage.local, or anything with the same promise-based
// get/set, which keeps this testable without a browser.

import { effectiveDefaults, OVERRIDABLE, originalDefault } from "./defaults.js";
import { hotkeyId, isValidHotkey } from "./hotkey.js";
import { migrateV1 } from "./migrate.js";
import { SCHEMA_VERSION, SHOWS, TRIGGERS, bindingError, cleanBinding, newId } from "./schema.js";
import { scopesOverlap } from "./scope.js";

export function createStore(area) {
  let queue = Promise.resolve();

  // Run fn after every earlier operation has finished.
  function serial(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  }

  async function read() {
    const data = await area.get({ schemaVersion: 1, bindings: {}, bindingsV2: {}, defaultsV2: {} });
    return data;
  }

  async function migrate() {
    const data = await read();
    if (data.schemaVersion >= SCHEMA_VERSION) return { migrated: false };
    const { bindingsV2, defaultsV2, report } = migrateV1(data.bindings);
    await area.set({ schemaVersion: SCHEMA_VERSION, bindingsV2, defaultsV2 });
    return { migrated: true, report };
  }

  // Other enabled bindings that the same key would also fire on some page.
  function conflictsFor(binding, bindingsV2, defaultsV2) {
    if (!binding.enabled) return [];
    const id = hotkeyId(binding.hotkey);
    const others = [
      ...Object.values(bindingsV2).filter((b) => b.id !== binding.id),
      ...effectiveDefaults(defaultsV2).filter((d) => d.id !== binding.id),
    ];
    return others
      .filter((o) => o.enabled && o.trigger === binding.trigger && hotkeyId(o.hotkey) === id && scopesOverlap(o.scope, binding.scope))
      .map((o) => ({ id: o.id, name: o.name, scope: o.scope }));
  }

  const ops = {
    async migrate() {
      return { ok: true, ...(await migrate()) };
    },

    async put({ binding }) {
      await migrate();
      const b = cleanBinding({ ...binding, problem: undefined });
      const error = bindingError(b);
      if (error) return { ok: false, error };
      const { bindingsV2, defaultsV2 } = await read();
      const existing = bindingsV2[b.id];
      if (existing?.created) b.created = existing.created;
      if (!b.created) b.created = Date.now();
      // A problem note stays only while nothing about the binding changed.
      if (existing?.problem && JSON.stringify(cleanBinding({ ...existing, problem: undefined })) === JSON.stringify(b)) {
        b.problem = existing.problem;
      }
      bindingsV2[b.id] = b;
      await area.set({ bindingsV2 });
      return { ok: true, binding: b, conflicts: conflictsFor(b, bindingsV2, defaultsV2) };
    },

    async delete({ id }) {
      await migrate();
      const { bindingsV2 } = await read();
      if (!bindingsV2[id]) return { ok: false, error: "no such binding" };
      delete bindingsV2[id];
      await area.set({ bindingsV2 });
      return { ok: true };
    },

    async toggleAuto({ id }) {
      await migrate();
      const { bindingsV2 } = await read();
      const b = bindingsV2[id];
      if (!b || b.action.type !== "autoClick") return { ok: false, error: "not an auto-click binding" };
      b.action = { ...b.action, active: !b.action.active };
      await area.set({ bindingsV2 });
      return { ok: true, active: b.action.active };
    },

    async setDefault({ name, patch }) {
      await migrate();
      if (!originalDefault(name)) return { ok: false, error: "unknown built-in" };
      if (!patch || typeof patch !== "object") return { ok: false, error: "missing patch" };
      for (const k of Object.keys(patch)) if (!OVERRIDABLE.includes(k)) return { ok: false, error: `can't change ${k}` };
      if (patch.hotkey !== undefined && !isValidHotkey(patch.hotkey)) return { ok: false, error: "bad hotkey" };
      if (patch.trigger !== undefined && !TRIGGERS.includes(patch.trigger)) return { ok: false, error: "bad trigger" };
      if (patch.show !== undefined && !SHOWS.includes(patch.show)) return { ok: false, error: "bad show" };
      if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") return { ok: false, error: "bad enabled" };
      const { bindingsV2, defaultsV2 } = await read();
      defaultsV2[name] = { ...defaultsV2[name], ...patch };
      await area.set({ defaultsV2 });
      const merged = effectiveDefaults(defaultsV2).find((d) => d.action.name === name);
      return { ok: true, conflicts: conflictsFor(merged, bindingsV2, defaultsV2) };
    },

    // Merge a backup into the current bindings. Accepts an export from the
    // settings page (v2) or a dump of v1 storage. Returns how many were added.
    async import({ data }) {
      await migrate();
      if (!data || typeof data !== "object") return { ok: false, error: "not a Bindy backup" };
      const { bindingsV2, defaultsV2 } = await read();
      let incoming = [];
      let defaults = {};
      if (data.bindingsV2 && typeof data.bindingsV2 === "object") {
        incoming = Object.values(data.bindingsV2);
        defaults = data.defaultsV2 && typeof data.defaultsV2 === "object" ? data.defaultsV2 : {};
      } else if (data.bindings && typeof data.bindings === "object") {
        const migrated = migrateV1(data.bindings);
        incoming = Object.values(migrated.bindingsV2);
        defaults = migrated.defaultsV2;
      } else {
        return { ok: false, error: "no bindings found in that file" };
      }
      // Skip anything already here: same scope, key, trigger and action.
      const fingerprint = (b) => JSON.stringify([b.scope, hotkeyId(b.hotkey), b.trigger, b.action]);
      const have = new Set(Object.values(bindingsV2).map(fingerprint));
      let added = 0;
      let skipped = 0;
      let invalid = 0;
      for (const raw of incoming) {
        const b = cleanBinding({ ...raw, id: newId() });
        if (bindingError(b)) {
          invalid++;
          continue;
        }
        if (have.has(fingerprint(b))) {
          skipped++;
          continue;
        }
        have.add(fingerprint(b));
        bindingsV2[b.id] = b;
        added++;
      }
      for (const [name, o] of Object.entries(defaults)) {
        if (!originalDefault(name) || !o || typeof o !== "object") continue;
        const patch = {};
        if (isValidHotkey(o.hotkey)) patch.hotkey = o.hotkey;
        if (TRIGGERS.includes(o.trigger)) patch.trigger = o.trigger;
        if (SHOWS.includes(o.show)) patch.show = o.show;
        if (typeof o.enabled === "boolean") patch.enabled = o.enabled;
        if (Object.keys(patch).length) defaultsV2[name] = { ...defaultsV2[name], ...patch };
      }
      await area.set({ bindingsV2, defaultsV2 });
      return { ok: true, added, skipped, invalid };
    },

    async resetDefault({ name }) {
      await migrate();
      const { defaultsV2 } = await read();
      delete defaultsV2[name];
      await area.set({ defaultsV2 });
      return { ok: true };
    },
  };

  return {
    // Apply one operation message: { op, ...args }.
    apply(msg) {
      const fn = msg && Object.hasOwn(ops, msg.op) ? ops[msg.op] : null;
      if (!fn) return Promise.resolve({ ok: false, error: "unknown operation" });
      return serial(() => fn(msg)).catch((err) => ({ ok: false, error: String(err?.message || err) }));
    },
    migrate: () => serial(migrate),
  };
}
