// The single writer for bindings, run by the service worker. Content scripts
// and the settings page send it operations; it applies them one at a time, so
// concurrent edits from several tabs can't overwrite each other.
//
// `area` is chrome.storage.local, or anything with the same promise-based
// get/set, which keeps this testable without a browser.

import { effectiveDefaults, LEADER, OVERRIDABLE, originalDefault } from "./defaults.js";
import { hotkeyId, isValidHotkey } from "./hotkey.js";
import { SHOWS, TRIGGERS, bindingError, cleanBinding, newId } from "./schema.js";
import { scopesOverlap } from "./scope.js";

// Only well-formed entries, keyed by id.
function validBindings(obj) {
  const out = {};
  if (!obj || typeof obj !== "object") return out;
  for (const b of Object.values(obj)) {
    if (!bindingError(b)) out[b.id] = b;
  }
  return out;
}

export function createStore(area) {
  let queue = Promise.resolve();

  // Run fn after every earlier operation has finished.
  function serial(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  }

  async function read() {
    const data = await area.get({ bindings: {}, defaultOverrides: {} });
    return { bindings: validBindings(data.bindings), defaultOverrides: data.defaultOverrides || {} };
  }

  // Other enabled bindings that the same key would also fire on some page.
  function conflictsFor(binding, bindings, defaultOverrides) {
    if (!binding.enabled) return [];
    const id = hotkeyId(binding.hotkey);
    const others = [
      ...Object.values(bindings).filter((b) => b.id !== binding.id),
      ...effectiveDefaults(defaultOverrides).filter((d) => d.id !== binding.id),
    ];
    return others
      .filter((o) => o.enabled && o.trigger === binding.trigger && hotkeyId(o.hotkey) === id && scopesOverlap(o.scope, binding.scope))
      .map((o) => ({ id: o.id, name: o.name, scope: o.scope }));
  }

  function patchError(name, patch) {
    if (!patch || typeof patch !== "object") return "missing patch";
    // The leader must stay reachable: only its key can change.
    const allowed = name === LEADER ? ["hotkey"] : OVERRIDABLE;
    for (const k of Object.keys(patch)) if (!allowed.includes(k)) return `can't change ${k}`;
    if (patch.hotkey !== undefined && !isValidHotkey(patch.hotkey)) return "bad hotkey";
    if (patch.trigger !== undefined && !TRIGGERS.includes(patch.trigger)) return "bad trigger";
    if (patch.show !== undefined && !SHOWS.includes(patch.show)) return "bad show";
    if (patch.enabled !== undefined && typeof patch.enabled !== "boolean") return "bad enabled";
    return null;
  }

  const ops = {
    async put({ binding }) {
      const b = cleanBinding(binding || {});
      const error = bindingError(b);
      if (error) return { ok: false, error };
      const { bindings, defaultOverrides } = await read();
      b.created = bindings[b.id]?.created || b.created || Date.now();
      bindings[b.id] = b;
      await area.set({ bindings });
      return { ok: true, binding: b, conflicts: conflictsFor(b, bindings, defaultOverrides) };
    },

    async delete({ id }) {
      const { bindings } = await read();
      if (!Object.hasOwn(bindings, id)) return { ok: false, error: "no such binding" };
      delete bindings[id];
      await area.set({ bindings });
      return { ok: true };
    },

    async toggleAuto({ id }) {
      const { bindings } = await read();
      const b = Object.hasOwn(bindings, id) ? bindings[id] : null;
      if (!b || b.action.type !== "autoClick") return { ok: false, error: "not an auto-click binding" };
      b.action = { ...b.action, active: !b.action.active };
      await area.set({ bindings });
      return { ok: true, active: b.action.active };
    },

    async setDefault({ name, patch }) {
      if (!originalDefault(name)) return { ok: false, error: "unknown built-in" };
      const error = patchError(name, patch);
      if (error) return { ok: false, error };
      const { bindings, defaultOverrides } = await read();
      defaultOverrides[name] = { ...defaultOverrides[name], ...patch };
      await area.set({ defaultOverrides });
      const merged = effectiveDefaults(defaultOverrides).find((d) => d.action.name === name);
      return { ok: true, conflicts: conflictsFor(merged, bindings, defaultOverrides) };
    },

    async resetDefault({ name }) {
      const { defaultOverrides } = await read();
      delete defaultOverrides[name];
      await area.set({ defaultOverrides });
      return { ok: true };
    },

    // Merge an export from the settings page. Imported bindings get new ids;
    // ones identical to a binding already here are skipped.
    async import({ data }) {
      if (!data || typeof data !== "object" || !data.bindings || typeof data.bindings !== "object") {
        return { ok: false, error: "not a Bindy export" };
      }
      const { bindings, defaultOverrides } = await read();
      const fingerprint = (b) => JSON.stringify([b.scope, hotkeyId(b.hotkey), b.trigger, b.action]);
      const have = new Set(Object.values(bindings).map(fingerprint));
      let added = 0;
      let skipped = 0;
      let invalid = 0;
      for (const raw of Object.values(data.bindings)) {
        const b = cleanBinding({ ...raw, id: newId() });
        if (bindingError(b)) invalid++;
        else if (have.has(fingerprint(b))) skipped++;
        else {
          have.add(fingerprint(b));
          bindings[b.id] = b;
          added++;
        }
      }
      for (const [name, patch] of Object.entries(data.defaultOverrides || {})) {
        if (originalDefault(name) && !patchError(name, patch)) defaultOverrides[name] = { ...defaultOverrides[name], ...patch };
      }
      await area.set({ bindings, defaultOverrides });
      return { ok: true, added, skipped, invalid };
    },
  };

  return {
    // Apply one operation message: { op, ...args }.
    apply(msg) {
      const fn = msg && Object.hasOwn(ops, msg.op) ? ops[msg.op] : null;
      if (!fn) return Promise.resolve({ ok: false, error: "unknown operation" });
      return serial(() => fn(msg)).catch((err) => ({ ok: false, error: String(err?.message || err) }));
    },
  };
}
