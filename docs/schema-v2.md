# Storage schema v2 (proposal)

Status: approved 2026-12-15. Decisions below are settled.

## What it fixes

| Problem today | v2 |
|---|---|
| Bindings are identified by scope + hotkey, so deleting one deletes every binding on that key (B3) | Every binding has a stable `id` |
| Every tab and the settings page read-modify-write one big object, and concurrent edits are lost (B4) | Only the service worker writes, applying changes in order |
| Hotkeys are stored as typed characters (`alt+˚`, `shift+!`), and settings writes modifiers in another order (B1, B5) | `{ code, mods }` in one canonical order; matching ignores keyboard layout |
| Changing a binding's type leaves it without the fields the new type needs (B2) | `action` is validated per type before it's written |
| `scope` is both the storage key and sometimes a field; default overrides hide in the all-pages list (D3) | `scope` is a field; default overrides have their own key |
| `mode` mixes when a binding fires with whether it's shown | `trigger` × `show`, as agreed for the leader layer |

## Shape

```js
// chrome.storage.local
{
  schemaVersion: 2,

  bindingsV2: {
    "b_k3f9x2a1": {
      id: "b_k3f9x2a1",
      name: "Skip ad",
      hotkey: { code: "KeyS", mods: [], key: "s" }, // mods ⊆ ctrl, meta, alt, shift (in that order); key is the label
      trigger: "direct",              // "direct" | "leader"
      show: "always",                 // "always" | "layer"
      scope: "www.youtube.com/watch", // "/" or host[/path], matched by exact host and whole path segments
      action: { type: "click", selector: "#skip", iframe: null, selectorAlt: null, selectorAltIframe: null },
      enabled: true,
      created: 1765843200000
    }
  },

  // Only the built-ins the user changed.
  defaultsV2: {
    toggleBindingMode: { hotkey: { code: "KeyB", mods: ["ctrl"], key: "b" }, trigger: "direct", show: "always" }
  },

  // Unchanged keys: theme, layout, barHidden.
  // The v1 `bindings` key is left untouched as a backup (see Migration).
}
```

### Actions

| type | fields |
|---|---|
| `click`, `toggle` | `selector`, optional `iframe`, `selectorAlt`, `selectorAltIframe` (toggle requires `selectorAlt`) |
| `autoClick` | `selector`, optional `iframe`, `active` |
| `emulate` | `hotkey` (same shape as a binding's hotkey) |
| `scroll` | `dy`, or `to: "top" \| "bottom"` |
| `hint` | none |
| `builtin` | `name`: one of `toggleBindingMode`, `editBinding`, `focusBar`, `toggleBarHidden`, `openSettings`, `changeTheme`, `changeLayout`, `blur` |

`core/schema.js` validates an action against this table. The worker refuses a write that fails validation, so a broken binding can't be saved.

A binding's type can be changed only where no new input is needed: between `click`, `toggle` (if it has a second element) and `autoClick`, or to `hint`. Anything else means binding again.

Bindings may also carry `problem`, a note shown in settings for bindings the migration turned off or couldn't fully convert. Saving the binding with any change clears it.

### Trigger and show

| v1 `mode` | `trigger` | `show` |
|---|---|---|
| `pinned` | direct | always |
| `background` (or missing) | direct | layer |
| `focused` | leader | layer |
| (new) | leader | always |

Until the leader key ships in phase 3, "leader" means "while the bar has focus", which is what focused mode does today.

## Matching and precedence

- A key event matches when `event.code` and the modifier set are equal. Bindings migrated from v1 that couldn't be mapped to a code keep `code: null` and match on `key`, and settings flags them for re-capture.
- When several bindings match, the most specific scope wins: a page or path beats a site, a site beats all pages, and user bindings beat built-ins.
- While the leader layer is open: leader binding, then a direct binding on the same key, otherwise the key is swallowed.

Built-in overrides may set `hotkey`, `trigger`, `show` and `enabled`.

## Writes

Content scripts and the settings page send changes to the worker, which applies them one at a time:

```js
{ type: "bindy-store", op: "put", binding }          // create or replace by id
{ type: "bindy-store", op: "delete", id }
{ type: "bindy-store", op: "toggleAuto", id }
{ type: "bindy-store", op: "setDefault", name, patch }
{ type: "bindy-store", op: "resetDefault", name }
```

The worker replies `{ ok: true, conflicts: [{ id, name }] }` (empty when nothing clashes) or `{ ok: false, error }`. A clash is another enabled binding with the same trigger and hotkey in an overlapping scope; it's reported, not refused. Reads stay direct (`chrome.storage.local.get` plus `onChanged`), because reads don't race.

## Migration

1. The worker migrates on install or update, and also on demand if a content script finds no `schemaVersion: 2` (first run after an update).
2. It reads v1 `bindings`, converts every entry and writes `bindingsV2`, `defaultsV2` and `schemaVersion: 2` in one `storage.set`. Running it again changes nothing.
3. v1 `bindings` is left untouched, so going back to an older build still finds the old bindings. A later release can delete it.
4. Hotkey strings are mapped to codes with a US-layout table: letters, digits, named keys, punctuation, shifted symbols and macOS Option characters (`˚` → `KeyK`). Anything else keeps `code: null` (see Matching).
5. Duplicate scope + hotkey pairs, which v1 allowed, become separate bindings with their own ids. The first one stays enabled, and the others are migrated disabled and flagged.

## Decisions

1. **Build:** esbuild bundles `src/` into `dist/` (ES modules; a small child-frame bundle and a top-frame bundle). Load `dist/` unpacked.
2. **Scopes:** readable `host/path` strings with exact host and whole-segment matching. A `*.host` wildcard can be added later.
3. **Conflicts:** warn and save anyway. The worker still reports the clash, the UI shows it, and at runtime the most specific scope wins.
