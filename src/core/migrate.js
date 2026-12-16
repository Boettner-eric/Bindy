// v1 -> v2 storage migration. Pure: takes the v1 `bindings` object and
// returns the v2 keys. The service worker writes them in one storage.set and
// leaves v1 `bindings` untouched as a backup.

import { hotkeyId, parseHotkeyString } from "./hotkey.js";
import { BUILTIN_NAMES, actionError, cleanBinding, modeFromV1, newId } from "./schema.js";

function actionFromV1(b) {
  const type = b.type || "click";
  const el = () => {
    const a = { selector: b.selector };
    if (b.iframe) a.iframe = b.iframe;
    if (b.selectorAlt) a.selectorAlt = b.selectorAlt;
    if (b.selectorAltIframe) a.selectorAltIframe = b.selectorAltIframe;
    return a;
  };
  switch (type) {
    case "click":
      return { type: "click", ...el() };
    case "toggle":
      // v1 could save a toggle without its second element; it acted as a click.
      return { type: b.selectorAlt ? "toggle" : "click", ...el() };
    case "autoClick":
      return { type: "autoClick", ...el(), active: !!b.autoActive };
    case "emulate":
      return { type: "emulate", hotkey: parseHotkeyString(b.emulateKey) };
    case "scroll":
      return b.to === "top" || b.to === "bottom" ? { type: "scroll", to: b.to } : { type: "scroll", dy: b.dy };
    case "hint":
      return { type: "hint" };
    default:
      return BUILTIN_NAMES.includes(type) ? { type: "builtin", name: type } : { type };
  }
}

// Returns { bindingsV2, defaultsV2, report }.
export function migrateV1(v1 = {}, now = Date.now()) {
  const bindingsV2 = {};
  const defaultsV2 = {};
  const report = { migrated: 0, disabled: 0, needsKey: 0 };
  const seen = new Map(); // scope|trigger|hotkeyId -> name of the first binding
  let n = 0;

  for (const [scope, list] of Object.entries(v1 || {})) {
    if (!Array.isArray(list)) continue;
    for (const b of list) {
      if (!b || typeof b !== "object") continue;
      const mode = b.mode ? modeFromV1(b.mode) : null;

      if (b.builtin) {
        if (!BUILTIN_NAMES.includes(b.type)) continue;
        const o = {};
        const hotkey = parseHotkeyString(b.hotkey);
        if (hotkey) o.hotkey = hotkey;
        if (mode) Object.assign(o, mode);
        if (Object.keys(o).length) defaultsV2[b.type] = o;
        continue;
      }

      const hotkey = parseHotkeyString(b.hotkey) || { code: null, mods: [], key: "?" };
      const binding = {
        id: newId(),
        name: typeof b.name === "string" ? b.name : "",
        hotkey,
        ...(mode || modeFromV1(undefined)),
        scope,
        action: actionFromV1(b),
        enabled: true,
        created: now + n++,
      };

      const problems = [];
      const error = actionError(binding.action);
      if (error) {
        // v1 let a type change leave required fields behind. Keep the binding,
        // as a hint that does nothing, so the user can see and fix it.
        problems.push(`Was "${b.type}" but ${error}; rebind it`);
        binding.action = { type: "hint" };
        binding.enabled = false;
      }
      if (binding.hotkey.code === null) {
        problems.push("Press its hotkey again in settings to make it layout-independent");
        report.needsKey++;
      }
      const key = `${scope}|${binding.trigger}|${hotkeyId(binding.hotkey)}`;
      if (seen.has(key)) {
        problems.push(`Same hotkey as "${seen.get(key)}" on this page`);
        binding.enabled = false;
      } else {
        seen.set(key, binding.name);
      }

      if (problems.length) binding.problem = problems.join(". ");
      if (!binding.enabled) report.disabled++;
      report.migrated++;
      bindingsV2[binding.id] = cleanBinding(binding);
    }
  }
  return { bindingsV2, defaultsV2, report };
}
