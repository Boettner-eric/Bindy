// pageUrl is host + pathname, e.g. "www.youtube.com/watch".
// A scope is "/" (every page), or a host with an optional path:
//   "youtube.com"        every page on exactly that host
//   "youtube.com/"       the same
//   "youtube.com/watch"  /watch and pages below it, but not /watch-later
// Hosts must match exactly, so "bank.com" doesn't match "bank.com.evil.net".
export function scopeMatches(scope, pageUrl) {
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

export function matchBindings(bindings, pageUrl) {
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
