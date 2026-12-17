# Bindy

Keyboard shortcuts for any website. Bind a button to a key in two keystrokes, run browser and page commands from a palette, and see what every key does in a keyboard map.

![a screenshot of bindy](images/bindy.png)

## Features

- **Quick bind**: leader → `b` puts a letter on every clickable element. Pick one, press a key, done. Clicking works too, inside iframes as well.
- **Leader key**: Bindy's own actions sit behind one key, so they never take over a site's or the browser's shortcuts. It works from text fields and iframes, and can be set as a browser shortcut that sites can't block.
- **Command palette**: leader → `k` searches this page's bindings, 50+ commands and your open tabs. `Enter` runs, `Tab` binds a key.
- **Browser commands**: switch, open, close, reopen, duplicate, pin, mute and move tabs; close other, right-hand or duplicate tabs; last used tab; windows, full screen, zoom, back, forward, reload; split view.
- **Page commands**: click by hint, focus the first text field, scroll the box you're in, copy the URL or a Markdown link, print.
- **Keyboard map**: shows what every key does on this page, layer by layer, and marks clashes with the browser, text editing or your other bindings.
- **Binding types**: click an element, toggle between two, auto click one whenever it appears (skip ad buttons), emulate another key, or a hint that labels a site's own key.
- **Scopes**: a binding applies to one page, a site, a path or everywhere; the most specific wins.
- **Settings page**: edit, turn off, export and import bindings for every site; themes and layouts.
- **Private**: no network requests. Websites can't read or fake Bindy's messages or key presses, and its UI is sealed off from the page.

## Install

1. Clone the repo, then run `npm install` and `npm run build` (Node 22+). This creates `dist/`.
2. Open `chrome://extensions`, turn on Developer mode, choose Load unpacked and pick `dist/`.
3. Press `ctrl+f` (the leader), then `b` to bind your first shortcut.

## Keys

| Keys | Action |
| --- | --- |
| `ctrl+f` | Leader: open or close the layer |
| leader → `b` | Quick bind |
| leader → `e` | Edit bindings |
| leader → `k` | Command palette |
| leader → `h` | Show or hide the bar |
| leader → `s` | Settings |

In the layer, a bound key runs and closes it; any other key is ignored. `Escape`, the leader again or a click closes it. The leader is a placeholder for now and can be changed in settings, as can the other defaults.

In the palette, `Tab` binds a command to a key: a plain key goes behind the leader, a key with `ctrl`, `alt` or `⌘` works directly. `Shift+Enter` on a tab splits it with the current one.

## Binding modes

![binding modes](images/mode.png)

- **Pinned**: shown in the bar, always active
- **Background**: hidden until the layer opens, always active
- **Leader**: hidden, runs only after the leader
- **Leader, pinned**: shown, runs only after the leader

Hotkeys follow the physical key, so they keep working with Option/Alt and on other layouts. When two bindings share a key, the more specific scope wins and yours beat Bindy's. Bindy warns about a clash before saving but lets you keep it.

## How it works

Bindy saves a selector for the element you pick and clicks it when you press the key. Frames talk only through the extension's service worker, so pages can't send, read or fake its messages, and the bar lives in a closed shadow root. Permissions: `storage`, `tabs` (tab titles for the switcher) and `sessions` (reopen closed tabs).

Built for Chrome and other Chromium browsers. Dia ignores the usual way extensions switch tabs, so Bindy uses `tabs.highlight`, which both follow. Split view needs the split API from Chromium 155; the palette hides those commands where it's missing. The keyboard map knows Chrome's shortcuts, not Dia's or Arc's.

## Settings

![settings page screenshot](images/settings.png)

Leader → `s` opens a page to edit, turn off or delete bindings for every site, fix a scope, change the leader, and export or import a backup.

## Development

- `npm run watch` rebuilds `dist/` on change; reload the extension to pick it up.
- `npm test` runs the unit tests and an end-to-end suite in headless Chromium (`npx playwright install chromium`, or set `CHROMIUM`).
- `npm run playground` serves a manual test page at http://127.0.0.1:8417/: a checklist, elements to bind, a cross-site iframe and a log of what the page sees.
- `src/core` is shared logic, `src/content` the on-page UI and frame relay, `src/worker` the browser commands, `src/settings` the settings page. `docs/storage.md` describes the storage format.

## Known issues

- Emulated keys are synthetic and some sites (YouTube) ignore them; bind a click instead.
- A site redesign can break a binding's selector; edit it or bind again.
- Only frames placed directly in the page can be bound, not frames inside frames.

## Roadmap

- [ ] Pass-through: let a bound key reach the site too
- [ ] Workflows: several steps bound to one key or run from the palette
- [ ] Pick the default leader key
