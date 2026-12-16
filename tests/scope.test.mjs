// Unit tests for scope matching in scripts/storage.js.
//   node tests/scope.test.mjs
import fs from "node:fs";
import path from "node:path";
import assert from "node:assert";

const src = fs.readFileSync(path.join(import.meta.dirname, "../scripts/storage.js"), "utf8");
const { scopeMatches, matchBindings } = new Function("chrome", `${src}; return { scopeMatches, matchBindings };`)({});

const cases = [
  ["/", "anything.com/x", true],
  ["youtube.com/", "youtube.com/watch", true],
  ["youtube.com", "youtube.com/watch", true],
  ["www.youtube.com/", "youtube.com/watch", false],
  ["bank.com", "bank.com.evil.net/login", false],
  ["bank.com/", "bank.com.evil.net/login", false],
  ["bank.com", "bank.company.com/", false],
  ["youtube.com/watch", "youtube.com/watch", true],
  ["youtube.com/watch", "youtube.com/watch/123", true],
  ["youtube.com/watch", "youtube.com/watch-later", false],
  ["youtube.com/watch", "youtube.com/watchlist", false],
  ["youtube.com/watch/", "youtube.com/watch/123", true],
  ["https://youtube.com/watch", "youtube.com/watch", true],
  ["YouTube.com/watch", "youtube.com/watch", true],
  ["youtube.com/Watch", "youtube.com/watch", false],
  ["localhost:8080/", "localhost:8080/app", true],
  ["localhost:8080/", "localhost:9090/app", false],
  ["/Users/me/notes.html", "/Users/me/notes.html", true],
  ["/Users/me/notes.html", "example.com/Users/me/notes.html", false],
];
let failed = 0;
for (const [scope, url, want] of cases) {
  const got = scopeMatches(scope, url);
  if (got !== want) {
    failed++;
    console.log("FAIL", JSON.stringify(scope), "vs", JSON.stringify(url), "got", got, "want", want);
  }
}
const matched = matchBindings(
  { "/": [{ hotkey: "a" }], "youtube.com/": [{ hotkey: "b" }], "evil.com/": [{ hotkey: "c" }] },
  "youtube.com/watch",
);
assert.deepStrictEqual(matched.map((b) => `${b.hotkey}@${b.scope}`), ["a@/", "b@youtube.com/"]);
console.log(failed ? `${failed} of ${cases.length} scope cases failed` : `all ${cases.length} scope cases pass`);
process.exit(failed ? 1 : 0);
