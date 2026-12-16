import { test } from "node:test";
import assert from "node:assert/strict";
import { matchBindings, scopeMatches } from "../../src/core/scope.js";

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

for (const [scope, url, want] of cases) {
  test(`scope ${JSON.stringify(scope)} ${want ? "matches" : "does not match"} ${url}`, () => {
    assert.equal(scopeMatches(scope, url), want);
  });
}

test("matchBindings keeps only matching scopes and tags each binding", () => {
  const matched = matchBindings(
    { "/": [{ hotkey: "a" }], "youtube.com/": [{ hotkey: "b" }], "evil.com/": [{ hotkey: "c" }] },
    "youtube.com/watch",
  );
  assert.deepEqual(matched.map((b) => `${b.hotkey}@${b.scope}`), ["a@/", "b@youtube.com/"]);
});
