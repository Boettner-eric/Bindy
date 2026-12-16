import { test } from "node:test";
import assert from "node:assert/strict";
import { scopeMatches, scopeSpecificity, scopesOverlap } from "../../src/core/scope.js";
import { bindingsForPage } from "../../src/core/storage.js";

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

test("bindingsForPage keeps enabled bindings whose scope matches", () => {
  const list = [
    { name: "a", scope: "/", enabled: true },
    { name: "b", scope: "youtube.com/", enabled: true },
    { name: "c", scope: "evil.com/", enabled: true },
    { name: "d", scope: "youtube.com/", enabled: false },
  ];
  assert.deepEqual(bindingsForPage(list, "youtube.com/watch").map((b) => b.name), ["a", "b"]);
});

test("scope overlap", () => {
  assert.ok(scopesOverlap("/", "a.com/x"));
  assert.ok(scopesOverlap("a.com/", "a.com/x/y"));
  assert.ok(scopesOverlap("a.com/x/y", "a.com/x"));
  assert.ok(!scopesOverlap("a.com/x", "a.com/xy"));
  assert.ok(!scopesOverlap("a.com/", "b.com/"));
});

test("more specific scopes rank higher", () => {
  assert.ok(scopeSpecificity("/") < scopeSpecificity("a.com/"));
  assert.ok(scopeSpecificity("a.com/") < scopeSpecificity("a.com/watch"));
  assert.ok(scopeSpecificity("a.com/watch") < scopeSpecificity("a.com/watch/123"));
});
