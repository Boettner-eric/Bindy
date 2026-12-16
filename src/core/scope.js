// A scope says where a binding works. It is "/" (every page) or a host with
// an optional path, matched against the page's host + pathname:
//   "youtube.com"        every page on exactly that host
//   "youtube.com/"       the same
//   "youtube.com/watch"  /watch and pages below it, but not /watch-later
// Hosts must match exactly, so "bank.com" doesn't match "bank.com.evil.net".
// Hostless scopes ("/Users/me/notes.html") are for file:// pages.

export const ALL_PAGES = "/";

function parse(scope) {
  const clean = scope.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, "");
  const slash = clean.indexOf("/");
  const host = (slash === -1 ? clean : clean.slice(0, slash)).toLowerCase();
  const path = slash === -1 ? "/" : clean.slice(slash);
  return { host, path };
}

// Is `path` equal to `base`, or below it?
function pathWithin(path, base) {
  if (base === "/" || base === path) return true;
  const prefix = base.endsWith("/") ? base : base + "/";
  return path.startsWith(prefix);
}

export function scopeMatches(scope, pageUrl) {
  if (scope === ALL_PAGES) return true;
  const s = parse(scope);
  const p = parse(pageUrl);
  return s.host === p.host && pathWithin(p.path, s.path);
}

// Could some page be inside both scopes?
export function scopesOverlap(a, b) {
  if (a === ALL_PAGES || b === ALL_PAGES) return true;
  const x = parse(a);
  const y = parse(b);
  return x.host === y.host && (pathWithin(x.path, y.path) || pathWithin(y.path, x.path));
}

// Higher is more specific: all pages < a site < deeper paths.
export function scopeSpecificity(scope) {
  if (scope === ALL_PAGES) return 0;
  const { path } = parse(scope);
  return 1 + path.split("/").filter(Boolean).length;
}

export function pageUrlOf(location) {
  return `${location.host}${location.pathname}`;
}

export function siteScopeOf(location) {
  return `${location.host}/`;
}
