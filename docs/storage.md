# How Bindy stores bindings

Everything lives in `chrome.storage.local`:

```js
{
  // User bindings, by id.
  bindings: {
    "b_k3f9x2a1c0de": {
      id: "b_k3f9x2a1c0de",
      name: "Skip ad",
      hotkey: { code: "KeyS", mods: [], key: "s" }, // see Hotkeys
      trigger: "direct",              // "direct" | "leader"
      show: "always",                 // "always" | "layer"
      scope: "www.youtube.com/watch", // see Scopes
      action: { type: "click", selector: "#skip" },
      enabled: true,
      created: 1765843200000          // sort order
    }
  },

  // Only the built-ins the user changed, by built-in name.
  defaultOverrides: {
    toggleBindingMode: { hotkey: { code: "KeyB", mods: ["alt"], key: "b" } }
  },

  theme: "Skeletor",
  layout: "sidebar",
  barHidden: false
}
```

`core/schema.js` defines and validates the shape; `core/defaults.js` holds the built-ins.

## Hotkeys

`{ code, mods, key }`:

- `code` is the physical key (`KeyboardEvent.code`), so a binding keeps working whatever the keyboard layout or Option/Alt does to the typed character. It's `null` only if the browser reported no code, and then the hotkey matches on the typed character.
- `mods` is a subset of `ctrl, meta, alt, shift`, always in that order.
- `key` is the label shown in the bar and settings.

## Trigger and show

| | `show: "always"` | `show: "layer"` |
|---|---|---|
| `trigger: "direct"` | Pinned: shown, always works | Background: shown in the layer, always works |
| `trigger: "leader"` | Leader, pinned: shown, works only in the layer | Leader: shown in the layer, works only there |

The layer opens with the leader key (the built-in `leader` binding, or the `open-layer` browser command if the user assigned one). A bound key runs and closes it; any other key is swallowed and it stays open. Focus never moves.

## Scopes

`"/"` for every page, or a host with an optional path, matched against the page's host + pathname. Hosts match exactly; paths match whole segments, so `youtube.com/watch` covers `/watch` and `/watch/123` but not `/watch-later`.

## Actions

| type | fields |
|---|---|
| `click`, `toggle` | `selector`, optional `iframe`, `selectorAlt`, `selectorAltIframe` (toggle requires `selectorAlt`) |
| `autoClick` | `selector`, optional `iframe`, `active` |
| `emulate` | `hotkey` (same shape as a binding's hotkey) |
| `hint` | none |
| `builtin` | `name`: `leader`, or a command from `src/core/commands.js` (Bindy's own, page helpers like `scrollDown` or `copyUrl`, and browser actions like `newTab` or `zoomIn`) |

A binding's type can be changed only where no new input is needed: between `click`, `toggle` (if it has a second element) and `autoClick`, or to `hint`. Anything else means binding again.

Commands marked `worker: true` use the tabs and windows APIs, so the top frame asks the service worker to run them for its tab (`bindy-command`); child frames never can. The rest run in the page.

Built-in overrides may set `hotkey`, `trigger`, `show` and `enabled`, except the leader, which only lets its `hotkey` change so the layer stays reachable.

## Precedence

When several bindings match a key press:

1. The leader key always toggles the layer, whatever else uses it.
2. With the layer open, leader bindings come before direct ones. Outside it, only direct bindings fire.
3. User bindings beat built-ins.
4. The most specific scope wins: a path beats a site, a site beats all pages.
5. Then the oldest binding.

## Writes

Reads go straight to storage. Every change goes to the service worker (`core/store.js`), which applies them one at a time, so edits from several tabs can't overwrite each other:

```js
{ type: "bindy-store", op: "put", binding }      // create or replace by id
{ type: "bindy-store", op: "delete", id }
{ type: "bindy-store", op: "toggleAuto", id }
{ type: "bindy-store", op: "setDefault", name, patch }
{ type: "bindy-store", op: "resetDefault", name }
{ type: "bindy-store", op: "import", data }      // an export from settings
```

The worker refuses anything that fails validation and replies `{ ok: false, error }`. A successful `put` or `setDefault` replies `{ ok: true, conflicts: [{ id, name, scope }] }`: other enabled bindings with the same trigger and hotkey in an overlapping scope. Clashes are reported, not refused.

## Export

Settings → Export writes `{ bindy: "export", bindings, defaultOverrides, theme, layout }`. Import merges one back in: bindings get new ids, and ones identical to an existing binding are skipped.
