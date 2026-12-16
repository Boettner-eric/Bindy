import { test } from "node:test";
import assert from "node:assert/strict";
import { HINT_ALPHABET, hintLabels } from "../../src/core/hint-labels.js";

test("hint labels are unique, prefix-free and home-row first", () => {
  for (const n of [0, 1, 2, 14, 15, 196, 197, 500]) {
    const labels = hintLabels(n);
    assert.equal(labels.length, n);
    assert.equal(new Set(labels).size, n, `unique for ${n}`);
    for (const a of labels) for (const b of labels) if (a !== b) assert.ok(!b.startsWith(a), `${a} prefixes ${b}`);
  }
  assert.deepEqual(hintLabels(3), ["s", "a", "d"]);
  assert.equal(hintLabels(14).at(-1), HINT_ALPHABET.at(-1));
  assert.deepEqual(hintLabels(15).slice(0, 2), ["ss", "sa"]);
  assert.equal(hintLabels(197)[0].length, 3);
});
