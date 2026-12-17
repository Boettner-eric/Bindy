// The top frame: the bar, hotkey matching, and the bind and edit flows.
// Child frames only relay keys and clicks to it (see frames.js).

import { executeBinding, runCommand } from "./actions.js";
import { createBar, createDirections, createFocusTrap, hideDirections, renderBar, setBarActive, setBarHidden, showDirections } from "./bar.js";
import { editFlow, newBindingFlow } from "./flows.js";
import { broadcastForwardAll, broadcastHotkeys, dispatchToIframe, findFrameElement, handleHelloAck, notifyIframesBindingMode, onWorkerMessage, sendToWorker } from "./frames.js";
import { collectHintTargets, showHints } from "./hints.js";
import { closeKeymap, isKeymapOpen, keymapLeader, openKeymap, refreshKeymap } from "./keymap.js";
import { closeModal, isModalOpen } from "./modal.js";
import { closePalette, isPaletteOpen, openPalette } from "./palette.js";
import { activateElement, elementLabel, eventTarget, findInteractiveAncestor, getSelector, isTypingTarget, isVisible, safeQuery, shadowQuery } from "./selector.js";
import { applyLayout, applyTheme } from "./theme.js";
import { isFromBindyUi, mountUi, uiAccentColor } from "./ui.js";
import { browserKeys, platformOf } from "../core/browser-keys.js";
import { COMMANDS } from "../core/commands.js";
import { formatHotkey, hotkeyFromEvent, hotkeyId, hotkeyMatches, isModifierKey, isPlainEscape } from "../core/hotkey.js";
import { browserClash, browserClashText, buildKeyMap, compareBindings, isLeaderBinding } from "../core/keymap.js";
import { actionLabel, makeBinding } from "../core/schema.js";
import { ALL_PAGES } from "../core/scope.js";
import { pageUrlOf, scopesOverlap } from "../core/scope.js";
import { bindingsForPage, getBarHidden, loadBindings, onBarHiddenChange, onBindingsChange, putBinding, setDefault, toggleBarHidden } from "../core/storage.js";
import { getLayout, getTheme, onLayoutChange, onThemeChange } from "../core/themes.js";

// @font-face rules don't work inside shadow roots, so the font is declared on
// the page. Only the top frame shows UI, so only it needs the font.
function injectFontFace() {
  const fontStyle = document.createElement("style");
  fontStyle.textContent = `@font-face {
  font-family: "Bindy Fira Code";
  src: url("${chrome.runtime.getURL("fonts/FiraCode-Regular.woff2")}") format("woff2");
  font-weight: 400;
  font-style: normal;
}`;
  (document.head || document.documentElement).appendChild(fontStyle);
}

const isLeader = isLeaderBinding;
const PLATFORM = platformOf(navigator);
const BROWSER_KEYS = browserKeys(PLATFORM);

function initTopFrame() {
  let state = { bindings: [], defaults: [] };
  let pageBindings = []; // enabled user bindings for this page
  let liveDefaults = []; // enabled built-ins
  let layerOpen = false;
  let flowRunning = false;
  let pickRequest = null;
  let pickCleanup = null;
  let keyTrap = null; // takes every key while quick bind waits for one
  let captureCancel = null;
  let hintCancel = null; // click-by-hint is showing its letters
  let forwardingAll = false;
  let selectedElement = null;
  let notifyTimer = null;
  let autoObserver = null;
  const autoPresence = new Map();
  injectFontFace();

  const bar = createBar();
  const directions = createDirections();
  const focusTrap = createFocusTrap();

  // --- Bindings for this page ---

  function applyState(next) {
    state = next;
    pageBindings = bindingsForPage(state.bindings, pageUrlOf(window.location));
    liveDefaults = state.defaults.filter((d) => d.enabled);
    renderBar(bar, [...liveDefaults, ...pageBindings]);
    syncAutoObserver();
    broadcastHotkeys(frameKeys());
    refreshKeymap();
  }

  // What child frames do with keys while the layer is shut. They forward
  // `keys` to us: direct bindings (the leader among them), plus Escape to
  // cancel a pick. Those in `swallow` are also kept from their own page, as
  // this frame does: keys whose binding runs here, but not hint bindings,
  // which let the key through, and not a lone Escape.
  // While the layer is open they forward and keep every key.
  function frameKeys() {
    const groups = new Map();
    for (const b of [...liveDefaults, ...pageBindings]) {
      if (b.trigger !== "direct") continue;
      const id = hotkeyId(b.hotkey);
      groups.set(id, [...(groups.get(id) || []), b]);
    }
    const swallow = [];
    for (const [id, group] of groups) {
      const runs = group.find(isLeader) || group.sort(compareBindings(false))[0];
      if (runs.action.type !== "hint") swallow.push(id);
    }
    return { keys: [...new Set([...groups.keys(), "Escape"])], swallow };
  }

  function isLeaderKey(e) {
    const leader = liveDefaults.find(isLeader);
    return !!leader && hotkeyMatches(leader.hotkey, e);
  }

  // The binding a key press runs. Outside the layer only direct ones fire;
  // the order is the keyboard map's (see compareBindings in core/keymap.js).
  function findBinding(e, inLayer) {
    const usable = [...pageBindings, ...liveDefaults].filter(
      (b) => !isLeader(b) && hotkeyMatches(b.hotkey, e) && (b.trigger === "direct" || inLayer),
    );
    usable.sort(compareBindings(inLayer));
    return usable[0] || null;
  }

  async function loadInitialState() {
    const [loaded, hidden, theme, layout] = await Promise.all([loadBindings(), getBarHidden(), getTheme(), getLayout()]);
    applyState(loaded);
    setBarHidden(bar, hidden);
    applyTheme(theme);
    applyLayout(bar, layout);
  }

  loadInitialState();
  onBindingsChange(applyState);
  onBarHiddenChange((hidden) => setBarHidden(bar, hidden));
  onThemeChange((theme) => applyTheme(theme));
  onLayoutChange((layout) => applyLayout(bar, layout));

  const onNavigate = () => applyState(state);
  if (window.navigation) window.navigation.addEventListener("navigatesuccess", onNavigate);
  else window.addEventListener("popstate", onNavigate);

  // --- Auto click ---

  function syncAutoObserver() {
    const active = pageBindings.filter((b) => b.action.type === "autoClick" && b.action.active);
    autoObserver?.disconnect();
    autoObserver = null;
    for (const id of autoPresence.keys()) {
      if (!active.some((b) => b.id === id)) autoPresence.delete(id);
    }
    if (!active.length) return;

    // Only attributes that can show or hide an element matter.
    const observerOpts = { childList: true, subtree: true, attributes: true, attributeFilter: ["class", "style", "hidden", "aria-hidden", "open"] };
    const observedRoots = new Set();
    const observeRoot = (root) => {
      if (observedRoots.has(root)) return;
      observedRoots.add(root);
      autoObserver.observe(root, observerOpts);
    };
    const docFor = (a) => (a.iframe ? safeQuery(a.iframe)?.contentDocument || null : document);

    function collectShadowRoots() {
      for (const { action: a } of active) {
        const parts = a.selector.split(" >>> ");
        if (parts.length <= 1) continue;
        let root = docFor(a);
        for (let i = 0; root && i < parts.length - 1; i++) {
          const host = root.querySelector(parts[i]);
          if (!host?.shadowRoot) break;
          observeRoot(host.shadowRoot);
          root = host.shadowRoot;
        }
      }
    }

    function checkAll() {
      collectShadowRoots();
      for (const b of active) {
        const doc = docFor(b.action);
        const el = doc ? shadowQuery(b.action.selector, doc) : null;
        if (!el) autoPresence.set(b.id, false);
        else if (!autoPresence.get(b.id) && isVisible(el)) {
          activateElement(el);
          autoPresence.set(b.id, true);
        }
      }
    }

    // Busy pages mutate constantly; batch the checks. A timer rather than
    // requestAnimationFrame, which never fires in background tabs.
    let scheduled = false;
    autoObserver = new MutationObserver(() => {
      if (scheduled) return;
      scheduled = true;
      setTimeout(() => {
        scheduled = false;
        checkAll();
      }, 50);
    });
    observeRoot(document.body);
    checkAll();
  }

  // --- Picking elements for a new binding ---

  function clearSelection() {
    if (!selectedElement) return;
    selectedElement.classList.remove("bindy-selected");
    selectedElement.style.removeProperty("--bindy-accent");
    selectedElement = null;
  }

  function markSelected(el) {
    clearSelection();
    selectedElement = el;
    // Theme variables live in Bindy's shadow root, so pass the accent along.
    el.style.setProperty("--bindy-accent", uiAccentColor());
    el.classList.add("bindy-selected");
  }

  // Child frames forward every key while the layer is open or quick bind is
  // waiting for a key.
  function syncForwarding() {
    const on = layerOpen || !!keyTrap;
    if (on === forwardingAll) return;
    forwardingAll = on;
    broadcastForwardAll(on);
  }

  // Resolves to { selector, iframe?, element?, label? }, { more: true } if
  // the user asked for the full flow, or null if cancelled. With hints, every
  // visible clickable element gets a letter label to type.
  function pickElement(text, { hints = false } = {}) {
    finishPick(null);
    return new Promise((resolve) => {
      pickRequest = resolve;
      notifyIframesBindingMode(true);
      if (!hints) {
        showDirections(directions, text);
        return;
      }
      const h = showHints(collectHintTargets());
      showDirections(directions, h.count ? text : "No clickable elements in view · click one, Tab for more options, Esc to cancel");
      keyTrap = (e) => {
        if (e.ctrlKey || e.metaKey || e.altKey) return false; // leave browser shortcuts alone
        if (isPlainEscape(e)) return finishPick(null);
        if (e.key === "Tab") return finishPick({ more: true });
        if (e.key === "Backspace") return h.backspace();
        const ch = e.key.length === 1 ? e.key.toLowerCase() : "";
        if (!h.accepts(ch)) return;
        const el = h.type(ch);
        if (!el) return;
        markSelected(el);
        finishPick({ selector: getSelector(el), element: el, label: elementLabel(el) });
      };
      syncForwarding();
      pickCleanup = () => {
        h.destroy();
        keyTrap = null;
        syncForwarding();
      };
    });
  }

  function finishPick(value) {
    const resolve = pickRequest;
    if (!resolve) return;
    pickRequest = null;
    pickCleanup?.();
    pickCleanup = null;
    notifyIframesBindingMode(false);
    hideDirections(directions);
    resolve(value);
  }

  // Other enabled bindings (built-ins too) the key would collide with.
  function clashesFor(hotkey, scope, trigger, exceptId = null) {
    const id = hotkeyId(hotkey);
    return [...state.bindings, ...liveDefaults].filter(
      (b) => b.enabled && b.id !== exceptId && b.trigger === trigger && hotkeyId(b.hotkey) === id && scopesOverlap(b.scope, scope),
    );
  }

  // How a binding's key reads: "x", "ctrl+x", or "leader x".
  const keyText = (hotkey, trigger) => (trigger === "leader" ? `leader ${formatHotkey(hotkey)}` : formatHotkey(hotkey));

  // Wait for the key to bind. triggerFor(hotkey) says whether it will be a
  // direct or a leader key. A key already in use is flagged; pressing it
  // again uses it anyway. Resolves to { hotkey, trigger }, or null.
  function captureHotkey(name, { scope, triggerFor = () => "direct", exceptId = null, hint = "" } = {}) {
    return new Promise((resolve) => {
      let confirming = null;
      const say = (text) => showDirections(directions, text);
      function done(value) {
        keyTrap = null;
        captureCancel = null;
        syncForwarding();
        hideDirections(directions);
        resolve(value);
      }
      say(`Press a key for “${name}”${hint ? ` · ${hint}` : ""} · Esc to cancel`);
      keyTrap = (e) => {
        if (isPlainEscape(e)) return done(null);
        const hotkey = hotkeyFromEvent(e);
        const trigger = triggerFor(hotkey);
        const label = keyText(hotkey, trigger);
        if (isLeaderKey(e)) return say(`[${formatHotkey(hotkey)}] is the leader key · press another key`);
        const clash = clashesFor(hotkey, scope, trigger, exceptId);
        const browser = clash.length ? null : browserClash(hotkey, trigger, BROWSER_KEYS);
        if ((clash.length || browser) && confirming !== hotkeyId(hotkey)) {
          confirming = hotkeyId(hotkey);
          const what = clash.length ? `already runs “${clash[0].name}” here` : browserClashText(browser);
          return say(`[${label}] ${what} · press it again to use it anyway, or another key`);
        }
        done({ hotkey, trigger });
      };
      captureCancel = () => done(null);
      syncForwarding();
    });
  }

  function handleClick(e) {
    if (!pickRequest || !e.isTrusted) return;
    // Clicks on Bindy's own bar aren't picks.
    if (isFromBindyUi(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const target = findInteractiveAncestor(eventTarget(e));
    if (!target) return;
    markSelected(target);
    finishPick({ selector: getSelector(target), element: target, label: elementLabel(target) });
  }

  // A child frame picked an element. The service worker tells us which frame
  // it came from; find that frame's <iframe> element in this document.
  async function handleIframeElementPicked({ selector, frameId, label }) {
    if (!pickRequest || typeof selector !== "string") return;
    const frame = await findFrameElement(frameId);
    if (!frame || !pickRequest) return;
    finishPick({ selector, iframe: getSelector(frame), label: typeof label === "string" ? label.slice(0, 40) : null });
  }

  function activatePicked(el) {
    if (el.element) activateElement(el.element);
    else if (el.iframe) dispatchToIframe(el.iframe, el.selector, null);
  }

  function notify(text) {
    showDirections(directions, text);
    clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      if (!pickRequest) hideDirections(directions);
    }, 4000);
  }

  // --- Built-in actions ---

  // Quick bind: hint or click an element, press a key, done. The name comes
  // from the element, the scope is this page and the mode pinned; all of it
  // can be changed afterwards. Tab switches to the full flow for other types.
  async function toggleBindingMode() {
    if (flowRunning) {
      finishPick(null);
      captureCancel?.();
      closeModal();
      return;
    }
    flowRunning = true;
    setBarActive(bar, true);
    try {
      const picked = await pickElement("Type a hint or click an element · Tab for more options · Esc to cancel", { hints: true });
      if (!picked) return;
      if (picked.more) {
        await newBindingFlow({ pickElement, activate: activatePicked, notify });
        return;
      }
      const name = picked.label || "click";
      const scope = pageUrlOf(window.location);
      const key = await captureHotkey(name, { scope });
      if (!key) return;
      const { hotkey } = key;
      const action = { type: "click", selector: picked.selector };
      if (picked.iframe) action.iframe = picked.iframe;
      const res = await putBinding(makeBinding({ name, hotkey, scope, action }));
      notify(res.ok ? `Bound [${formatHotkey(hotkey)}] to “${name}” on this page · leader then e to change it` : `Not saved: ${res.error}`);
    } finally {
      flowRunning = false;
      finishPick(null);
      captureCancel?.();
      clearSelection();
      setBarActive(bar, false);
    }
  }

  function editBindings() {
    editFlow({ bindings: pageBindings, defaults: liveDefaults, notify });
  }

  // --- Command palette (leader k) ---
  // This page's bindings, every command, and the open tabs. Enter runs one;
  // Tab binds a key to a command, or changes a binding's key.

  const shortUrl = (url) => url.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, "");

  // Split commands are listed only once the worker says the browser can
  // split (Dia, for one, has its own split view but no API for it).
  const isSplitCommand = (c) => c.group === "Split";

  function commandItems(filter) {
    const live = [...pageBindings, ...liveDefaults];
    const keyOf = (name) => live.find((b) => b.action.type === "builtin" && b.action.name === name);
    return COMMANDS.filter((c) => !c.hidden && filter(c)).map((c) => {
      const b = keyOf(c.name);
      return {
        label: c.label,
        group: c.group,
        hotkey: b ? keyText(b.hotkey, b.trigger) : "",
        search: `${c.group} ${c.keywords || ""}`,
        bindable: true,
        command: c,
      };
    });
  }

  function paletteItems() {
    const bindings = pageBindings
      .filter((b) => b.action.type !== "builtin" && b.action.type !== "hint")
      .map((b) => ({
        label: b.name || actionLabel(b.action),
        group: "Binding",
        hotkey: keyText(b.hotkey, b.trigger),
        search: actionLabel(b.action),
        bindable: true,
        binding: b,
      }));
    return [...bindings, ...commandItems((c) => !isSplitCommand(c))];
  }

  function openCommandPalette() {
    if (flowRunning || isModalOpen() || keyTrap) return;
    setLayer(false);
    const palette = openPalette({ items: paletteItems(), onRun: runPaletteItem, onBind: bindPaletteItem, onSplit: splitPaletteItem });
    sendToWorker({ type: "bindy-list-tabs" }).then((res) => {
      if (!Array.isArray(res?.tabs)) {
        notify("Couldn't list the open tabs");
        return;
      }
      palette.addItems([
        ...(res.canSplit ? commandItems(isSplitCommand) : []),
        ...res.tabs.map((t) => ({ label: t.title, detail: shortUrl(t.url), group: "Tab", search: t.url, tab: t, splittable: res.canSplit })),
      ]);
    });
  }

  function tabRequest(type, item, what) {
    sendToWorker({ type, tabId: item.tab.id }).then((res) => {
      if (res && !res.ok) notify(`Couldn't ${what}: ${res.error}`);
    });
  }

  function runPaletteItem(item) {
    if (item.tab) tabRequest("bindy-switch-tab", item, "switch tabs");
    else if (item.binding) executeBinding(item.binding, ctx);
    else if (item.command) runCommand(item.command.name, ctx);
  }

  function splitPaletteItem(item) {
    tabRequest("bindy-split-tab", item, "split");
  }

  // A new key for a binding, Bindy's own included. Resolves to it, or null.
  async function changeKey(b) {
    const key = await captureHotkey(b.name, { scope: b.scope, triggerFor: () => b.trigger, exceptId: b.id });
    if (!key) return null;
    const res = b.builtin ? await setDefault(b.action.name, { hotkey: key.hotkey }) : await putBinding({ ...b, hotkey: key.hotkey });
    notify(res.ok ? `“${b.name}” is now [${keyText(key.hotkey, b.trigger)}]` : `Not saved: ${res.error}`);
    return res.ok ? key.hotkey : null;
  }

  async function bindPaletteItem(item) {
    if (flowRunning) return;
    flowRunning = true;
    try {
      if (item.binding) {
        await changeKey(item.binding);
        return;
      }
      // A command works on every page. A plain (or shift+) key goes behind
      // the leader so it can't take over a site's own keys; one with ctrl,
      // alt or ⌘ works directly. Either can be changed later with leader e.
      const c = item.command;
      const key = await captureHotkey(c.label, {
        scope: ALL_PAGES,
        triggerFor: (h) => (h.mods.some((m) => m !== "shift") ? "direct" : "leader"),
        hint: "plain keys work after the leader",
      });
      if (!key) return;
      const name = c.label[0].toLowerCase() + c.label.slice(1);
      const res = await putBinding(makeBinding({ name, hotkey: key.hotkey, trigger: key.trigger, show: "layer", scope: ALL_PAGES, action: { type: "builtin", name: c.name } }));
      notify(res.ok ? `Bound [${keyText(key.hotkey, key.trigger)}] to “${name}” on every page` : `Not saved: ${res.error}`);
    } finally {
      flowRunning = false;
    }
  }

  // --- Keyboard map ---
  // Every key on this page, layer by layer, from the command palette.

  function keySlots() {
    return buildKeyMap({ bindings: [...pageBindings, ...liveDefaults], browser: BROWSER_KEYS });
  }

  function openKeyboardMap(view) {
    if (flowRunning || isModalOpen() || keyTrap) return;
    setLayer(false);
    openKeymap({
      getSlots: keySlots,
      leader: liveDefaults.find(isLeader)?.hotkey || null,
      page: pageUrlOf(window.location),
      platform: PLATFORM,
      view,
      onChangeKey: changeKeyFromMap,
    });
  }

  // Change a key from the map, then come back to it showing the new key.
  async function changeKeyFromMap(b) {
    if (flowRunning) return;
    flowRunning = true;
    let hotkey = null;
    try {
      hotkey = await changeKey(b);
    } finally {
      flowRunning = false;
    }
    const layer = b.trigger === "leader" ? "leader" : "direct";
    openKeyboardMap(hotkey ? { layer, mods: hotkey.mods, select: hotkey.code } : { layer, mods: b.hotkey.mods, select: b.hotkey.code });
  }

  // --- Click by hint ---
  // Letters on everything clickable in view; typing one clicks it.

  function clickByHint() {
    if (keyTrap || flowRunning) return;
    const h = showHints(collectHintTargets());
    if (!h.count) {
      h.destroy();
      notify("Nothing to click in view");
      return;
    }
    showDirections(directions, "Type a hint to click · Esc to cancel");
    const stop = () => {
      h.destroy();
      keyTrap = null;
      hintCancel = null;
      syncForwarding();
      hideDirections(directions);
    };
    keyTrap = (e) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return false;
      if (isPlainEscape(e)) return stop();
      if (e.key === "Backspace") return h.backspace();
      const ch = e.key.length === 1 ? e.key.toLowerCase() : "";
      if (!h.accepts(ch)) return;
      const el = h.type(ch);
      if (!el) return;
      stop();
      activateElement(el);
    };
    hintCancel = stop;
    syncForwarding();
  }

  // --- The layer ---
  // The leader key opens it; focus stays where it was. A bound key runs and
  // closes it; any other key is swallowed and it stays open. Escape, the
  // leader again, or a click on the page closes it.

  function setLayer(open) {
    if (open === layerOpen) return;
    layerOpen = open;
    bar.classList.toggle("bindy-bar--layer", open);
    syncForwarding();
  }

  const ctx = { toggleBindingMode, editBindings, toggleBarHidden, openPalette: openCommandPalette, openKeyboardMap, clickByHint, notify };

  // --- Keys ---

  function swallow(e) {
    e.preventDefault();
    e.stopPropagation();
  }

  function handleKeys(e) {
    // Keys Bindy emulates itself must not trigger bindings again.
    if (e.isTrusted === false) return;

    if (keyTrap) {
      if (isModifierKey(e.key)) return;
      if (keyTrap(e) !== false) swallow(e);
      return;
    }

    if (layerOpen) {
      if (isModifierKey(e.key)) return;
      swallow(e);
      if (isPlainEscape(e) || isLeaderKey(e)) return setLayer(false);
      const m = findBinding(e, true);
      if (!m) return; // not bound: stay open
      setLayer(false);
      executeBinding(m, ctx);
      return;
    }

    if (flowRunning) {
      // While picking an element, Escape cancels (so does a direct bind key, if the user made one).
      if (isModalOpen()) return;
      const m = findBinding(e, false);
      if (isPlainEscape(e) || (m?.action.type === "builtin" && m.action.name === "toggleBindingMode")) {
        e.preventDefault();
        e.stopPropagation();
        toggleBindingMode();
      }
      return;
    }
    if (isModalOpen() || isKeymapOpen()) return;
    if (isPaletteOpen()) {
      // The palette handles its own keys; the leader closes it.
      if (isLeaderKey(e)) {
        swallow(e);
        closePalette();
      }
      return;
    }
    if (isTypingTarget(eventTarget(e)) && !e.ctrlKey && !e.metaKey && !e.altKey) return;

    if (isLeaderKey(e)) {
      swallow(e);
      setLayer(true);
      return;
    }
    const match = findBinding(e, false);
    if (match && executeBinding(match, ctx)) swallow(e);
  }

  // Clicking the bar opens or closes the layer without taking focus; a click
  // anywhere else on the page closes it.
  bar.addEventListener("mousedown", (e) => {
    e.preventDefault();
    setLayer(!layerOpen);
  });
  document.addEventListener(
    "pointerdown",
    (e) => {
      if (isFromBindyUi(e)) return;
      if (layerOpen) setLayer(false);
      hintCancel?.();
    },
    true,
  );
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    setLayer(false);
    hintCancel?.();
    closePalette();
    closeKeymap();
  });

  function mount() {
    if (!document.body) return;
    mountUi(bar);
    mountUi(directions);
    mountUi(focusTrap);
  }
  if (document.body) mount();
  else document.addEventListener("DOMContentLoaded", mount);

  document.addEventListener("click", handleClick, true);
  document.addEventListener("keydown", handleKeys, true);

  // Child frames reach us only through the service worker, never through
  // window messages, so a page or ad frame can't forge keys or picks.
  onWorkerMessage({
    "bindy-get-keys": () => frameKeys(),
    "bindy-key": (msg) => {
      if (typeof msg.key !== "string") return;
      handleKeys({
        key: msg.key,
        code: typeof msg.code === "string" ? msg.code : "",
        ctrlKey: !!msg.ctrlKey,
        metaKey: !!msg.metaKey,
        shiftKey: !!msg.shiftKey,
        altKey: !!msg.altKey,
        target: document.body,
        preventDefault() {},
        stopPropagation() {},
      });
    },
    "bindy-picked": (msg) => {
      handleIframeElementPicked(msg);
    },
    "bindy-hello-ack": (msg) => {
      handleHelloAck(msg);
    },
    // The browser-level leader shortcut (chrome.commands), via the worker.
    "bindy-leader": () => {
      if (isPaletteOpen()) return closePalette();
      if (isKeymapOpen()) return keymapLeader();
      if (flowRunning || isModalOpen() || keyTrap) return;
      setLayer(!layerOpen);
    },
  });

  // After cmd+tab, focus the invisible trap so keydown events reach the
  // document.
  window.addEventListener("focus", () => {
    const ae = document.activeElement;
    if (!ae || ae === document.body || ae === document.documentElement) {
      focusTrap.focus({ preventScroll: true });
    }
  });
}

initTopFrame();
