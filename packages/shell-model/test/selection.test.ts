import assert from "node:assert/strict";
import { test } from "node:test";
import { NO_SELECTION, prune, select, selectedInOrder } from "../src/selection.js";

const units = [["a"], ["b"], ["c", "d"], ["e"]];

test("Ctrl-click takes the tab in front with it, and comes back to nothing", () => {
  const two = select(NO_SELECTION, "b", "toggle", units, "a");
  assert.deepEqual(selectedInOrder(two, units), ["a", "b"]);
  assert.equal(select(two, "b", "toggle", units, "a").ids.size, 0);
});

test("a split is one row", () => {
  const s = select(NO_SELECTION, "d", "toggle", units, "a");
  assert.deepEqual(selectedInOrder(s, units), ["a", "c", "d"]);
  assert.deepEqual(selectedInOrder(select(s, "c", "toggle", units, "b"), units), ["a"]);
});

test("Shift-click runs from the anchor and keeps what was picked before", () => {
  const first = select(NO_SELECTION, "e", "toggle", units, "a");
  assert.deepEqual(selectedInOrder(first, units), ["a", "e"]);
  assert.deepEqual(selectedInOrder(select(first, "c", "range", units, "a"), units), ["a", "c", "d", "e"]);
  assert.deepEqual(selectedInOrder(select(NO_SELECTION, "c", "range", units, "a"), units), ["a", "b", "c", "d"]);
});

test("rows that went away are forgotten", () => {
  const s = select(NO_SELECTION, "e", "range", units, "a");
  assert.deepEqual(selectedInOrder(prune(s, [["a"], ["e"]], "a"), units), ["a", "e"]);
  assert.equal(prune(s, [["a"]], "a").ids.size, 0);
});
