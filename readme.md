# Bindy

A chrome extension to allow users to define custom keyboard shortcuts on any website

![a screenshot of bindy](images/bindy.png)

## How it works

Bindy captures the dom path of a user selected element then when you press the hotkey it emulates a user click. Frames talk to each other only through the extension's service worker, so websites can't send or read Bindy's messages, and the bar and modals live in a closed shadow root that pages can't inspect. All of bindy's functionality is achieved via vanilla js and chrome functions and there is no network traffic or external dependencies.

## Features

- bind any clickable element to a hotkey
- emulate an existing hotkey with another one
- a command palette (leader → `k`) to run or bind any of 40+ actions, and switch tabs
- a keyboard map of every key on the page, yours, Bindy's and the browser's, with clashes marked
- bind browser actions: tabs (new, close, reopen, pin, mute, move, close others or duplicates, last used), split view, windows, zoom, back and forward
- bind page helpers: click by hint, focus the first text field, scroll, copy the URL or a Markdown link
- site-specific hotkeys scoped to the current page path
- auto click an element when it appears (i.e. a skip ad button)

## Installation

1. clone this repo or download it via `Code` -> `Download Zip` (unzip it if you download it)
2. in the bindy folder run `npm install` then `npm run build` (needs Node 22 or newer). This creates a `dist` folder
3. go to `chrome://extensions` and enable Developer mode in the top right corner
4. click `load unpacked` and select the `dist` folder inside bindy
5. press `ctrl + f` (the leader key) then `b` to start binding new shortcuts!

## Development

- `npm run watch` rebuilds `dist` whenever a file in `src` changes. Click reload on the extension in `chrome://extensions` to pick it up
- `npm test` runs the unit tests and an end-to-end suite in a headless Chromium. If you don't have Playwright's Chromium, run `npx playwright install chromium` first or point `CHROMIUM` at a Chromium build
- `src/core` holds code shared by the content scripts, the settings page and the service worker. `src/content` is the on-page UI and frame relay, `src/worker` the browser commands the service worker runs, `src/settings` the options page
- `docs/storage.md` describes how bindings are stored

## Default Keyboard Shortcuts

Bindy's own actions sit behind a leader key, so they don't take over the browser's shortcuts. Press the leader to open the layer, then one key:

| Keys         | Action                 |
| ------------ | ---------------------- |
| `ctrl+f`     | The leader: open or close the layer |
| leader → `b` | Quick bind a new shortcut |
| leader → `e` | Edit existing bindings |
| leader → `h` | Show / hide the bar    |
| leader → `s` | Open settings          |
| leader → `k` | Command palette        |

A key that's bound runs and closes the layer. Any other key is ignored and the layer stays open; `Escape`, the leader again, or a click on the page closes it. Focus stays where it was, so the leader works from inside text fields and iframes. You can also click the bar to open the layer.

**Quick bind** (leader → `b`) puts a letter on every clickable element in view. Type one, or click any element (inside iframes too), then press the key you want. The binding is named after the element, works on the current page and is pinned; change any of that later with leader → `e` or in settings. If the key is already in use Bindy tells you; press it again to use it anyway, or pick another. Press `Tab` instead of a letter for the full flow, which also makes toggle, auto click, emulate, hint and built-in action bindings.

**The command palette** (leader → `k`) searches this page's bindings, every command and your open tabs. Type a few letters (`ct` finds "Close tab"), then `Enter` to run it or `Tab` to bind a key to it. A command bound this way works on every page; a plain key goes behind the leader (leader → your key) so it can't take over a site's own shortcuts, while a key with `ctrl`, `alt` or `⌘` works directly. On one of your bindings, `Tab` changes its key. The same commands are under "Browser or Bindy action" in the full bind flow, and settings can switch a binding to another command.

**The keyboard map** ("Show the keyboard map" in the palette) draws a keyboard showing what each key does on this page: your bindings, Bindy's, the browser's shortcuts and text editing keys. Hold a modifier to see that layer, press the leader to see the keys behind it, and press or point at a key to see everything on it, in the order it runs. An amber dot marks a binding that takes over a browser or text key; a red one marks a binding that never runs, because another comes first or because the browser keeps the key (`⌘T`, `⌘W` and other tab and window keys never reach a page). `Change key` moves a binding from there. Binding a key the browser uses now warns first too. The browser keys are Chrome's; Dia and Arc add a few of their own that it doesn't know about.

**Split view** commands put two tabs side by side: split with a new tab or the last used tab, switch sides, or unsplit. In the palette, `Shift+Enter` on an open tab splits it with the current one. They use the split view API from Chromium 155 and say so when the browser has none. Dia runs on Chromium 159 but draws its own tabs, so whether its split view follows these commands hasn't been tested yet.

Browser commands need the `tabs` and `sessions` permissions (to list tabs by title and reopen closed ones). They use Chrome's standard extension APIs, so they should also work in Chromium browsers like Dia, but they're only tested in Chromium.

The leader can be changed under Leader key in settings (`ctrl+f` is a placeholder for now). Sites can block keys they handle themselves, so settings also lets you assign the leader as a browser shortcut, which always works. The other defaults can be rebound from the edit screen (leader → `e`).

## Binding Modes

![binding modes](images/mode.png)

- **Pinned** keeps shortcuts visible in the bar and active all the time
- **Background** hides a shortcut from the bar but keeps it active. When the layer is open the bar expands to show all background shortcuts
- **Leader** hides a shortcut from the bar and only runs it after the leader key. This is most useful for uncommon shortcuts, or keys the site already uses
- **Leader, pinned** keeps a shortcut visible in the bar but only runs it after the leader key, so you can see it without it taking over a key the site uses

Hotkeys follow the physical key, so a binding keeps working with Option/Alt held or on another keyboard layout. If two bindings use the same key on a page, the one with the more specific scope wins (a page beats a site, a site beats all pages), and your own bindings beat the defaults. Bindy warns you when a new hotkey clashes but still saves it.

## Scopes

- This page: the exact current url (i.e. https://www.youtube.com/watch)
- This site: the current url path (i.e https://www.youtube.com)
- All pages: every website
- Custom path: a host plus a path (i.e. www.youtube.com/watch). It matches that path and the pages below it, but not lookalikes such as /watch-later or another host that starts with the same name

## Settings Page

![settings page screenshot](images/settings.png)

Bindy has a built in action `ctrl + s` to open a full settings page to edit/delete keybinds for all sites. This can be useful for removing or editing keybinds without actually visiting a site or to fix the page scope for complex urls. Bindings can also be turned off without deleting them, and Export / Import under Backup saves all your bindings to a file and merges them back in.

## Known Issues

- Emulation doesn't always work as we can only send synthetic keyboard events and some sites will ignore them. (Youtube). An easy work around is to use click element instead
- Some iframes don't work properly
- If a site changes a dom component it might break a shortcut (you can always edit it)

## Roadmap

- [x] auto (toggle on /off)
- [ ] toggle default behavior (pass through)
- [x] web interface for settings
- [ ] add creation flow to settings
