# Bindy

A chrome extension to allow users to define custom keyboard shortcuts on any website

![a screenshot of bindy](images/bindy.png)

## How it works

Bindy captures the dom path of a user selected element then when you press the hotkey it emulates a user click. Frames talk to each other only through the extension's service worker, so websites can't send or read Bindy's messages, and the bar and modals live in a closed shadow root that pages can't inspect. All of bindy's functionality is achieved via vanilla js and chrome functions and there is no network traffic or external dependencies.

## Features

- bind any clickable element to a hotkey
- emulate an existing hotkey with another one
- set a hotkey for common browser actions (scroll, theme, layout)
- site-specific hotkeys scoped to the current page path
- auto click an element when it appears (i.e. a skip ad button)

## Installation

1. clone this repo or download it via `Code` -> `Download Zip` (unzip it if you download it)
2. in the bindy folder run `npm install` then `npm run build` (needs Node 22 or newer). This creates a `dist` folder
3. go to `chrome://extensions` and enable Developer mode in the top right corner
4. click `load unpacked` and select the `dist` folder inside bindy
5. press `ctrl + f` to focus bindy and start binding new shortcuts!

Updating from an older version keeps your bindings: they're converted to the new format the first time the extension loads, and the old copy is left in storage untouched.

### Moving over from a version you loaded from the bindy folder itself

Chrome keeps each unpacked extension's data under an id made from its folder, so loading `dist` instead of the bindy folder starts with empty bindings. To bring yours across:

1. before switching, open the old Bindy's settings page (`ctrl + s` → Open settings page), open DevTools (`cmd + option + i` or `ctrl + shift + i`) and run this in the Console. It downloads `bindy-old.json`:

   ```js
   chrome.storage.local.get(null, (d) => { const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify(d)])); a.download = "bindy-old.json"; a.click(); });
   ```

2. remove the old Bindy, load `dist` as above, open the new settings page and click **Import** under Backup, then pick that file

## Development

- `npm run watch` rebuilds `dist` whenever a file in `src` changes. Click reload on the extension in `chrome://extensions` to pick it up
- `npm test` runs the unit tests and an end-to-end suite in a headless Chromium. If you don't have Playwright's Chromium, run `npx playwright install chromium` first or point `CHROMIUM` at a Chromium build
- `src/core` holds code shared by the content scripts, the settings page and the service worker. `src/content` is the on-page UI and frame relay, `src/settings` the options page
- `docs/schema-v2.md` describes how bindings are stored

## Default Keyboard Shortcuts

| Shortcut | Action                 |
| -------- | ---------------------- |
| `ctrl+f` | Focus the Bindy bar    |
| `ctrl+b` | Toggle bind mode       |
| `ctrl+e` | Edit existing bindings |
| `ctrl+h` | Show / hide the bar    |
| `ctrl+s` | Open settings          |

All default shortcuts can be rebound (including the edit keybind) from the edit screen (`ctrl + e`).

## Binding Modes

![binding modes](images/mode.png)

- **Pinned** keeps shortcuts visible in the bar and active regardless of focus state
- **Background** hides a shortcut from the bar but keeps it active. When the bar is focused it expands to show all background shortcuts
- **Focused** hides a shortcut from the bar and only lets it activate when the bar is focused. This is most useful for uncommon shortcuts or global shortcuts that you don't always need
- **Focused, pinned** keeps a shortcut visible in the bar but only lets it activate when the bar is focused, so you can see it without it taking over a key the site uses

Hotkeys follow the physical key, so a binding keeps working with Option/Alt held or on another keyboard layout. If two bindings use the same key on a page, the one with the more specific scope wins (a page beats a site, a site beats all pages), and your own bindings beat the defaults. Bindy warns you when a new hotkey clashes but still saves it.

## Scopes

- This page: the exact current url (i.e. https://www.youtube.com/watch)
- This site: the current url path (i.e https://www.youtube.com)
- All pages: every website
- Custom path: a host plus a path (i.e. www.youtube.com/watch). It matches that path and the pages below it, but not lookalikes such as /watch-later or another host that starts with the same name

## Settings Page

![settings page screenshot](images/settings.png)

Bindy has a built in action `ctrl + s` to open a full settings page to edit/delete keybinds for all sites. This can be useful for removing or editing keybinds without actually visiting a site or to fix the page scope for complex urls. Bindings can also be turned off without deleting them, and any binding that needs attention (for example two bindings that shared a key before an update) is marked with a `!` that explains why.

## Known Issues

- Emulation doesn't always work as we can only send synthetic keyboard events and some sites will ignore them. (Youtube). An easy work around is to use click element instead
- Some iframes don't work properly
- If a site changes a dom component it might break a shortcut (you can always edit it)

## Roadmap

- [x] auto (toggle on /off)
- [ ] toggle default behavior (pass through)
- [x] web interface for settings
- [ ] add creation flow to settings
