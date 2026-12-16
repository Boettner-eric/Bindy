function storageGet(defaults) {
  return new Promise((resolve) => {
    chrome.storage.local.get(defaults, resolve);
  });
}

function storageSet(data) {
  return new Promise((resolve) => {
    chrome.storage.local.set(data, resolve);
  });
}

async function getBindings(pageUrl) {
  const { bindings } = await storageGet({ bindings: {} });
  return matchBindings(bindings, pageUrl);
}

async function addBinding(scope, binding) {
  const { bindings } = await storageGet({ bindings: {} });
  const list = bindings[scope] || [];
  list.push(binding);
  bindings[scope] = list;
  await storageSet({ bindings });
}

function onBindingsChange(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.bindings) return;
    const pageUrl = `${window.location.host}${window.location.pathname}`;
    cb(matchBindings(changes.bindings.newValue || {}, pageUrl));
  });
}

// pageUrl is host + pathname, e.g. "www.youtube.com/watch".
// A scope is "/" (every page), or a host with an optional path:
//   "youtube.com"        every page on exactly that host
//   "youtube.com/"       the same
//   "youtube.com/watch"  /watch and pages below it, but not /watch-later
// Hosts must match exactly, so "bank.com" doesn't match "bank.com.evil.net".
function scopeMatches(scope, pageUrl) {
  if (scope === "/") return true;
  const clean = scope.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const slash = clean.indexOf("/");
  const scopeHost = (slash === -1 ? clean : clean.slice(0, slash)).toLowerCase();
  const scopePath = slash === -1 ? "/" : clean.slice(slash);

  const pageSlash = pageUrl.indexOf("/");
  const pageHost = (pageSlash === -1 ? pageUrl : pageUrl.slice(0, pageSlash)).toLowerCase();
  const pagePath = pageSlash === -1 ? "/" : pageUrl.slice(pageSlash);

  // Hostless scopes ("/Users/me/notes.html") are for file:// pages.
  if (scopeHost !== pageHost) return false;
  if (scopePath === "/" || scopePath === pagePath) return true;
  const base = scopePath.endsWith("/") ? scopePath : scopePath + "/";
  return pagePath.startsWith(base);
}

function matchBindings(bindings, pageUrl) {
  const matched = [];
  for (const scope in bindings) {
    if (scopeMatches(scope, pageUrl)) {
      for (const b of bindings[scope]) {
        matched.push({ ...b, scope });
      }
    }
  }
  return matched;
}

async function removeBinding(scope, hotkey) {
  const { bindings } = await storageGet({ bindings: {} });
  const list = bindings[scope] || [];
  bindings[scope] = list.filter((b) => b.hotkey !== hotkey);
  if (bindings[scope].length === 0) delete bindings[scope];
  await storageSet({ bindings });
}

async function updateBinding(oldScope, oldHotkey, newScope, newBinding) {
  const { bindings } = await storageGet({ bindings: {} });
  const oldList = bindings[oldScope] || [];
  bindings[oldScope] = oldList.filter((b) => b.hotkey !== oldHotkey);
  if (bindings[oldScope].length === 0) delete bindings[oldScope];
  const newList = bindings[newScope] || [];
  newList.push(newBinding);
  bindings[newScope] = newList;
  await storageSet({ bindings });
}

async function getBarHidden() {
  const { barHidden } = await storageGet({ barHidden: false });
  return barHidden;
}

async function toggleBarHidden() {
  const { barHidden } = await storageGet({ barHidden: false });
  chrome.storage.local.set({ barHidden: !barHidden });
}

function onBarHiddenChange(cb) {
  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes.barHidden) return;
    cb(changes.barHidden.newValue);
  });
}

async function saveDefaultOverride(type, overrides) {
  const { bindings } = await storageGet({ bindings: {} });
  const list = bindings["/"] || [];
  const existing = list.find((b) => b.builtin && b.type === type);
  if (existing) {
    Object.assign(existing, overrides);
  } else {
    list.push({ type, builtin: true, ...overrides });
  }
  bindings["/"] = list;
  await storageSet({ bindings });
}

async function resetDefaultOverride(type) {
  const { bindings } = await storageGet({ bindings: {} });
  const list = bindings["/"] || [];
  bindings["/"] = list.filter((b) => !(b.builtin && b.type === type));
  if (bindings["/"].length === 0) delete bindings["/"];
  await storageSet({ bindings });
}
