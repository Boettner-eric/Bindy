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

const DEFAULT_BINDINGS = [
  {
    hotkey: "ctrl+b",
    type: "toggleBindingMode",
    name: "bind",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+e",
    type: "editBinding",
    name: "edit",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+f",
    type: "focusBar",
    name: "focus bar",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+h",
    type: "toggleBarHidden",
    name: "hide bar",
    builtin: true,
    mode: "pinned",
  },
  {
    hotkey: "ctrl+s",
    type: "openSettings",
    name: "settings",
    builtin: true,
    mode: "pinned",
  },
];

function splitBindings(allBindings) {
  const overrides = {};
  const userBindings = [];
  for (const b of allBindings) {
    if (b.builtin) {
      overrides[b.type] = b;
    } else {
      userBindings.push(b);
    }
  }
  const defaults = DEFAULT_BINDINGS.map((b) => {
    const o = overrides[b.type];
    if (!o) return b;
    return { ...b, ...o, hotkey: o.hotkey || b.hotkey };
  });
  return { defaults, userBindings };
}

function initTopFrame() {
  let bindingMode = false;
  let awaitingClick = null;
  let selectedElement = null;
  let pageBindings = [];
  let effectiveDefaults = [...DEFAULT_BINDINGS];
  let barWasHidden = false;
  let previousFocus = null;
  let autoObserver = null;
  const autoPresence = new Map();
  injectFontFace();
  function getPagePath() {
    return `${window.location.host}${window.location.pathname}`;
  }

  function handleNavigation() {
    getBindings(getPagePath()).then(applyBindings);
  }

  if (window.navigation) {
    window.navigation.addEventListener("navigatesuccess", handleNavigation);
  } else {
    window.addEventListener("popstate", handleNavigation);
  }

  const bar = createBar();
  const directions = createDirections();
  const focusTrap = createFocusTrap();

  function syncAutoObserver() {
    const active = pageBindings.filter((b) => b.type === "autoClick" && b.autoActive);

    if (autoObserver) {
      autoObserver.disconnect();
      autoObserver = null;
    }

    for (const key of autoPresence.keys()) {
      if (!active.some((b) => b.selector === key)) autoPresence.delete(key);
    }

    if (active.length === 0) return;

    const observerOpts = { childList: true, subtree: true, attributes: true };
    const observedRoots = new Set();

    function observeRoot(root) {
      if (observedRoots.has(root)) return;
      observedRoots.add(root);
      autoObserver.observe(root, observerOpts);
    }

    function getDocForBinding(b) {
      if (!b.iframe) return document;
      const frame = safeQuery(b.iframe);
      return frame?.contentDocument || null;
    }

    function queryInDoc(selector, doc) {
      if (!doc) return null;
      return shadowQuery(selector, doc);
    }

    function collectShadowRoots() {
      for (const b of active) {
        const parts = b.selector.split(" >>> ");
        if (parts.length <= 1) continue;
        const doc = getDocForBinding(b);
        if (!doc) continue;
        let root = doc;
        for (let i = 0; i < parts.length - 1; i++) {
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
        const wasPresent = autoPresence.get(b.selector) ?? false;
        const el = queryInDoc(b.selector, getDocForBinding(b));
        if (!el) {
          autoPresence.set(b.selector, false);
        } else if (!wasPresent && isVisible(el)) {
          activateElement(el);
          autoPresence.set(b.selector, true);
        }
      }
    }

    autoObserver = new MutationObserver(checkAll);
    observeRoot(document.body);
    checkAll();
  }

  function applyBindings(allBindings) {
    const split = splitBindings(allBindings);
    effectiveDefaults = split.defaults;
    pageBindings = split.userBindings;
    renderBar(bar, effectiveDefaults, pageBindings);
    syncAutoObserver();
    broadcastHotkeys(forwardableHotkeys());
  }

  // Keys child frames should forward to us: everything that can fire while
  // focus is outside the bar, plus Escape to leave bind mode.
  function forwardableHotkeys() {
    const live = [
      ...filterByMode(effectiveDefaults, false),
      ...filterByMode(pageBindings, false),
    ];
    return [...new Set([...live.map((b) => b.hotkey), "escape"])];
  }

  async function loadInitialState() {
    const [allBindings, hidden, theme, layout] = await Promise.all([
      getBindings(getPagePath()),
      getBarHidden(),
      getTheme(),
      getLayout(),
    ]);
    applyBindings(allBindings);
    setBarHidden(bar, hidden);
    applyTheme(theme);
    applyLayout(bar, layout);
  }

  loadInitialState();

  onBarHiddenChange((hidden) => setBarHidden(bar, hidden));
  onBindingsChange(applyBindings);
  onThemeChange((theme) => applyTheme(theme));
  onLayoutChange((layout) => applyLayout(bar, layout));

  function clearSelection() {
    if (selectedElement) {
      selectedElement.classList.remove("bindy-selected");
      selectedElement.style.removeProperty("--bindy-accent");
      selectedElement = null;
    }
  }

  function markSelected(el) {
    clearSelection();
    selectedElement = el;
    // Theme variables live in Bindy's shadow root, so pass the accent along.
    el.style.setProperty("--bindy-accent", uiAccentColor());
    el.classList.add("bindy-selected");
  }

  function toggleBindingMode() {
    bindingMode = !bindingMode;
    notifyIframesBindingMode(bindingMode);
    setBarActive(bar, bindingMode);
    if (!bindingMode) {
      awaitingClick = null;
      clearSelection();
      closeHotkeyModal();
      hideDirections(directions);
      renderBar(bar, effectiveDefaults, pageBindings);
    } else {
      startBindFlow();
    }
  }

  async function startBindFlow() {
    const result = await openTypePickerModal();
    if (!result) {
      if (bindingMode) toggleBindingMode();
      return;
    }

    if (result.needsElement) {
      awaitingClick = { bindingType: result.bindingType };
      showDirections(directions, "Click an element · Esc to cancel");
    } else {
      await addBinding(result.scope, result);
      if (bindingMode) toggleBindingMode();
    }
  }

  async function completeElementPick(targetEl) {
    const { bindingType } = awaitingClick;
    awaitingClick = null;

    const result = await openElementModal(targetEl, bindingType, getPagePath(), {
      onNeedsAlt(onAltElement) {
        awaitingClick = { onAltElement };
        notifyIframesBindingMode(true);
        showDirections(directions, "Click the alternate element");
      },
    });
    clearSelection();
    if (result) await addBinding(result.scope, result);
    if (bindingMode) toggleBindingMode();
  }

  async function handleClick(e) {
    if (!bindingMode || !awaitingClick) return;
    // Clicks on Bindy's own bar aren't picks.
    if (isFromBindyUi(e)) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const target = findInteractiveAncestor(eventTarget(e));
    if (!target) return;

    if (awaitingClick.onAltElement) {
      const { onAltElement } = awaitingClick;
      awaitingClick = null;
      markSelected(target);
      showDirections(directions, "Alternate element captured");
      onAltElement(target);
      return;
    }

    markSelected(target);
    await completeElementPick(target);
  }

  // A child frame picked an element. The service worker tells us which frame
  // it came from; find that frame's <iframe> element in this document.
  async function handleIframeElementPicked({ selector, frameId }) {
    if (!bindingMode || !awaitingClick || typeof selector !== "string") return;
    const frame = await findFrameElement(frameId);
    if (!frame || !bindingMode || !awaitingClick) return;
    const iframeSelector = getSelector(frame);

    if (awaitingClick.onAltElement) {
      const { onAltElement } = awaitingClick;
      awaitingClick = null;
      showDirections(directions, "Alternate element captured");
      onAltElement({ selector, iframeSelector });
      return;
    }

    await completeElementPick({ selector, iframeSelector });
  }

  async function editBindings() {
    await openEditModal(pageBindings, effectiveDefaults, DEFAULT_BINDINGS);
  }

  function focusBar() {
    if (deepActiveElement() === bar) {
      bar.blur();
      restorePreviousFocus();
    } else {
      previousFocus = deepActiveElement();
      bar.focus({ preventScroll: true });
    }
  }

  function restorePreviousFocus() {
    const el = previousFocus;
    previousFocus = null;
    if (el && el.isConnected) {
      el.focus({ preventScroll: true });
    }
  }

  function doToggleBarHidden() {
    const wasBarFocused = deepActiveElement() === bar;
    const temporarilyShown = wasBarFocused && bar.classList.contains("bindy-bar--hidden");
    bar.blur();
    if (wasBarFocused) restorePreviousFocus();
    if (!temporarilyShown) toggleBarHidden();
  }

  const ctx = { toggleBindingMode, editBindings, focusBar, toggleBarHidden: doToggleBarHidden };

  function handleKeys(e) {
    if (activeModal) return;

    if (bindingMode && awaitingClick && isPlainEscape(e)) {
      e.preventDefault();
      e.stopPropagation();
      toggleBindingMode();
      return;
    }

    if (isTypingTarget(eventTarget(e)) && !e.ctrlKey && !e.metaKey && !e.altKey) return;

    const barFocused = deepActiveElement() === bar;

    if (barFocused && isPlainEscape(e)) {
      e.preventDefault();
      e.stopPropagation();
      bar.blur();
      restorePreviousFocus();
      return;
    }

    // While in binding mode, disable all bindings
    const candidates = bindingMode
      ? []
      : [
          ...filterByMode(effectiveDefaults, barFocused),
          ...filterByMode(pageBindings, barFocused),
        ];

    const match = findMatchingBinding(candidates, e);
    if (!match) return;
    if (executeBinding(match, ctx)) {
      e.preventDefault();
      e.stopPropagation();
    }
  }

  function filterByMode(bindings, barFocused) {
    return bindings.filter((b) => {
      if (b.type === "focusBar") return true;
      if (b.mode === "focused") return barFocused;
      return true;
    });
  }

  // Click bar to deliberately focus it (activates focused-mode bindings)
  bar.addEventListener("mousedown", () => {
    if (deepActiveElement() !== bar) {
      previousFocus = deepActiveElement();
    }
  });
  bar.addEventListener("click", () => {
    bar.focus({ preventScroll: true });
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
    "bindy-get-keys": () => forwardableHotkeys(),
    "bindy-key": (msg) => {
      if (typeof msg.key !== "string") return;
      handleKeys({
        key: msg.key,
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
  });

  // After cmd+tab, focus the invisible trap so keydown events reach the
  // document without activating focused-mode bindings on the bar.
  window.addEventListener("focus", () => {
    const ae = document.activeElement;
    if (!ae || ae === document.body || ae === document.documentElement) {
      focusTrap.focus({ preventScroll: true });
    }
  });
}

function init() {
  if (window.top !== window) {
    initChildFrame();
  } else {
    initTopFrame();
  }
}

init();
