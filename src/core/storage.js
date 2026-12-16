// Reading Bindy's settings, and asking the service worker to change bindings.
// Reads go straight to chrome.storage; binding writes go through the worker
// (see store.js) so they're applied one at a time.

import { effectiveDefaults } from "./defaults.js";
import { bindingError } from "./schema.js";
import { scopeMatches } from "./scope.js";

export function storageGet(defaults) {
  return chrome.storage.local.get(defaults);
}

export function storageSet(data) {
  return chrome.storage.local.set(data);
}

export async function sendStoreOp(op) {
  try {
    const res = await chrome.runtime.sendMessage({ type: "bindy-store", ...op });
    return res || { ok: false, error: "no response" };
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
}

export const putBinding = (binding) => sendStoreOp({ op: "put", binding });
export const deleteBinding = (id) => sendStoreOp({ op: "delete", id });
export const toggleAutoClick = (id) => sendStoreOp({ op: "toggleAuto", id });
export const setDefault = (name, patch) => sendStoreOp({ op: "setDefault", name, patch });
export const resetDefault = (name) => sendStoreOp({ op: "resetDefault", name });
export const importBackup = (data) => sendStoreOp({ op: "import", data });

const KEYS = { bindings: {}, defaultOverrides: {} };

// { bindings: [...], overrides: {...}, defaults: [...] }
export async function loadBindings() {
  return toState(await storageGet(KEYS));
}

function toState(data) {
  const bindings = Object.values(data.bindings || {})
    .filter((b) => !bindingError(b))
    .sort((a, b) => (a.created || 0) - (b.created || 0));
  const overrides = data.defaultOverrides || {};
  return { bindings, overrides, defaults: effectiveDefaults(overrides) };
}

export function onBindingsChange(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !(changes.bindings || changes.defaultOverrides)) return;
    storageGet(KEYS).then((data) => cb(toState(data)));
  });
}

export function bindingsForPage(bindings, pageUrl) {
  return bindings.filter((b) => b.enabled && scopeMatches(b.scope, pageUrl));
}

export async function getBarHidden() {
  const { barHidden } = await storageGet({ barHidden: false });
  return barHidden;
}

export async function toggleBarHidden() {
  const { barHidden } = await storageGet({ barHidden: false });
  await storageSet({ barHidden: !barHidden });
}

export function onBarHiddenChange(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.barHidden) return;
    cb(changes.barHidden.newValue);
  });
}
