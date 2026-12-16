// Reading Bindy's settings, and asking the service worker to change bindings.
// Reads go straight to chrome.storage; binding writes go through the worker
// (see store.js) so they're applied one at a time.

import { effectiveDefaults } from "./defaults.js";
import { SCHEMA_VERSION } from "./schema.js";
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

// { bindings: [...], overrides: {...}, defaults: [...] }, migrating first if
// this is the first read after an update.
export async function loadBindings() {
  let data = await storageGet({ schemaVersion: 1, bindingsV2: {}, defaultsV2: {} });
  if (data.schemaVersion < SCHEMA_VERSION) {
    await sendStoreOp({ op: "migrate" });
    data = await storageGet({ schemaVersion: 1, bindingsV2: {}, defaultsV2: {} });
  }
  return toState(data);
}

function toState({ bindingsV2, defaultsV2 }) {
  const bindings = Object.values(bindingsV2 || {}).sort((a, b) => (a.created || 0) - (b.created || 0));
  return { bindings, overrides: defaultsV2 || {}, defaults: effectiveDefaults(defaultsV2 || {}) };
}

export function onBindingsChange(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !(changes.bindingsV2 || changes.defaultsV2)) return;
    storageGet({ bindingsV2: {}, defaultsV2: {} }).then((data) => cb(toState(data)));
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
