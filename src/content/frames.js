// Frame messaging.
//
// Frames never act on window.postMessage: everything goes through the service
// worker (background.js), which page scripts can't reach. The one postMessage
// left is a "hello" carrying a random token, used only so the top frame can
// learn which <iframe> element belongs to which frameId. It grants nothing, so
// a forged or intercepted hello does no harm: unknown tokens are ignored.

import { activateElement, elementLabel, eventTarget, findInteractiveAncestor, getSelector, isTypingTarget, isVisible, safeQuery } from "./selector.js";
import { eventIds, isModifierKey } from "../core/hotkey.js";

export function sendToWorker(msg) {
  try {
    return chrome.runtime.sendMessage(msg).catch(() => null);
  } catch (_) {
    // The extension was reloaded or removed; this content script is orphaned.
    return Promise.resolve(null);
  }
}

// Handle messages relayed by our own service worker, and nothing else.
// A handler's return value, if any, is sent back as the response.
export function onWorkerMessage(handlers) {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab) return;
    const handler =
      msg && typeof msg.type === "string" && Object.hasOwn(handlers, msg.type)
        ? handlers[msg.type]
        : null;
    if (!handler) return;
    const result = handler(msg);
    if (result !== undefined) sendResponse(result);
  });
}

export function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  return [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");
}

// --- Child frames ---

export function initChildFrame() {
  // Only direct children of the top frame can be bound to; the top frame
  // stores them by their <iframe> selector.
  const isDirectChild = window.parent === window.top;
  let picking = false;
  // Ids of hotkeys the top frame will act on (see hotkeyId). Other keys
  // never leave this frame. Those in `kept` don't reach this page either
  // (see frameKeys in top.js).
  let hotkeys = new Set(["Escape"]);
  let kept = new Set();
  function setKeys(msg) {
    if (!msg || !Array.isArray(msg.keys)) return;
    hotkeys = new Set(msg.keys);
    kept = new Set(Array.isArray(msg.swallow) ? msg.swallow : []);
  }
  // While the top frame wants every key (its layer is open, or quick bind is
  // waiting for a letter), keys go to it instead of the page.
  let forwardAll = false;

  function handleBindClick(e) {
    if (!e.isTrusted) return; // a script's click isn't the user's pick
    const target = findInteractiveAncestor(eventTarget(e));
    if (!target) return;
    e.preventDefault();
    e.stopPropagation();
    sendToWorker({ type: "bindy-picked", selector: getSelector(target), label: elementLabel(target) });
  }

  function setPicking(on) {
    if (!isDirectChild || on === picking) return;
    picking = on;
    if (on) document.addEventListener("click", handleBindClick, true);
    else document.removeEventListener("click", handleBindClick, true);
  }

  function handleDispatch(selector, selectorAlt) {
    if (typeof selector !== "string") return;
    const el = safeQuery(selector);
    const alt = typeof selectorAlt === "string" ? safeQuery(selectorAlt) : null;
    const target = el && isVisible(el) ? el : alt;
    if (!target) return;
    // Pause the picker so this programmatic click isn't reported as a pick.
    const wasPicking = picking;
    setPicking(false);
    activateElement(target);
    setPicking(wasPicking);
  }

  onWorkerMessage({
    "bindy-bind-mode": (msg) => {
      setPicking(msg.on === true);
    },
    "bindy-keys": (msg) => {
      setKeys(msg);
    },
    "bindy-forward-all": (msg) => {
      forwardAll = msg.on === true;
    },
    "bindy-dispatch": (msg) => {
      handleDispatch(msg.selector, msg.selectorAlt);
      return true; // delivered
    },
  });

  window.addEventListener("message", (evt) => {
    if (evt.source !== window.parent) return;
    const msg = evt.data;
    if (!msg || msg.type !== "bindy-hello" || typeof msg.token !== "string") return;
    sendToWorker({ type: "bindy-hello-ack", token: msg.token });
  });

  document.addEventListener(
    "keydown",
    (e) => {
      // Only keys the user pressed: a script in this frame, such as an ad,
      // could otherwise make some up to run the top page's bindings.
      if (!e.isTrusted || isModifierKey(e.key)) return;
      if (forwardAll) {
        e.preventDefault();
        e.stopPropagation();
      } else {
        // Plain typing stays in the field; chords like the leader still count.
        if (isTypingTarget(eventTarget(e)) && !e.ctrlKey && !e.metaKey && !e.altKey) return;
        const ids = eventIds(e);
        if (!ids.some((id) => hotkeys.has(id))) return;
        if (ids.some((id) => kept.has(id))) {
          e.preventDefault();
          e.stopPropagation();
        }
      }
      sendToWorker({
        type: "bindy-key",
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        metaKey: e.metaKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
      });
    },
    true,
  );

  // The top frame broadcasts hotkeys when they change; ask once in case it
  // loaded before this frame did.
  sendToWorker({ type: "bindy-get-keys" }).then(setKeys);
}

// --- Top frame ---

export const frameIds = new WeakMap(); // <iframe> element -> frameId
export const pendingHellos = new Map(); // token -> { frame, resolve }

// Learn the frameId of an <iframe> element: post it a token, and wait for its
// content script to send the token back through the service worker, which
// stamps the reply with the sender's real frameId.
export function identifyFrame(frame) {
  if (frameIds.has(frame)) return Promise.resolve(frameIds.get(frame));
  if (!frame.contentWindow) return Promise.resolve(null);
  return new Promise((resolve) => {
    const token = randomToken();
    pendingHellos.set(token, { frame, resolve });
    frame.contentWindow.postMessage({ type: "bindy-hello", token }, "*");
    setTimeout(() => {
      if (pendingHellos.delete(token)) resolve(null);
    }, 1000);
  });
}

export function handleHelloAck({ token, frameId }) {
  const pending = pendingHellos.get(token);
  if (!pending || !Number.isInteger(frameId)) return;
  pendingHellos.delete(token);
  frameIds.set(pending.frame, frameId);
  pending.resolve(frameId);
}

export async function findFrameElement(frameId) {
  const frames = [...document.querySelectorAll("iframe, frame")];
  const ids = await Promise.all(frames.map(identifyFrame));
  const i = ids.indexOf(frameId);
  return i === -1 ? null : frames[i];
}

export function notifyIframesBindingMode(entering) {
  sendToWorker({ type: "bindy-bind-mode", on: entering });
  if (entering) {
    // Learn frame ids up front so a pick can be matched to its <iframe>.
    for (const frame of document.querySelectorAll("iframe, frame")) {
      identifyFrame(frame);
    }
  }
}

export function broadcastHotkeys({ keys, swallow }) {
  sendToWorker({ type: "bindy-keys", keys, swallow });
}

export function broadcastForwardAll(on) {
  sendToWorker({ type: "bindy-forward-all", on });
}

// Send a binding dispatch into a specific iframe. Returns whether the iframe
// exists; the dispatch itself completes asynchronously.
export function dispatchToIframe(iframeSelector, selector, selectorAlt) {
  const frame = safeQuery(iframeSelector);
  if (!frame?.contentWindow) return false;
  identifyFrame(frame).then((frameId) => {
    if (frameId === null) return;
    sendToWorker({
      type: "bindy-dispatch",
      frameId,
      selector,
      selectorAlt: selectorAlt || null,
    }).then((delivered) => {
      // The frame went away or was replaced; identify it again next time.
      if (delivered !== true) frameIds.delete(frame);
    });
  });
  return true;
}
