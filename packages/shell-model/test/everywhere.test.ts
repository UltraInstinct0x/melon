import assert from "node:assert/strict";
import { test } from "node:test";
import { arrangeEverywhere, emptyTabs, favoritesOf, localOrders, reduce, type TabsAction, type TabsState } from "../src/index.js";

// Spaces A and B share a profile; Space C has its own.
const profiles = { A: "p1", B: "p1", C: "p2" };
const run = (state: TabsState, ...actions: TabsAction[]) => actions.reduce((s, a) => arrangeEverywhere(reduce(s, a), profiles), state);
const start = () =>
  run(emptyTabs("A"), { type: "open", id: "mail", url: "https://mail.example.com/" }, { type: "everywhere", id: "mail", on: true });
const inGrid = (s: TabsState) => favoritesOf(s).map((t) => t.id);

test("Spaces of one profile share the page; another profile gets its own, once", () => {
  let s = start();
  assert.deepEqual(inGrid(s), ["mail"]);
  s = run(s, { type: "space", space: "B" });
  assert.deepEqual(inGrid(s), ["mail"]);
  s = run(s, { type: "space", space: "C" });
  assert.deepEqual(inGrid(s), ["mail~p2"]);
  assert.equal(s.tabs.find((t) => t.id === "mail~p2")!.url, "https://mail.example.com/");
  s = run(s, { type: "space", space: "A" }, { type: "space", space: "C" });
  assert.equal(s.tabs.length, 2);
});

test("renaming shows on every page, closing only unloads, removing takes every page", () => {
  let s = run(start(), { type: "space", space: "C" }, { type: "rename", id: "mail~p2", name: "Inbox" });
  assert.equal(s.tabs.find((t) => t.id === "mail")!.name, "Inbox");
  s = run(s, { type: "close", id: "mail~p2" });
  assert.equal(s.tabs.length, 2);
  s = run(s, { type: "close", id: "mail~p2", force: true });
  assert.equal(s.tabs.length, 0);
});

test("turned off, only the page it was done to stays", () => {
  const s = run(start(), { type: "space", space: "C" }, { type: "everywhere", id: "mail~p2", on: false }, { type: "space", space: "A" });
  assert.deepEqual(s.tabs.map((t) => [t.id, t.space, !!t.favorite]), [["mail~p2", "C", true]]);
});

test("its record stays filed under its Space, and a deleted Space keeps it", () => {
  let s = run(start(), { type: "space", space: "B" });
  assert.equal(s.tabs[0]!.filed, "A");
  assert.ok(localOrders(s, () => 1).has("mail"));
  s = arrangeEverywhere(s, profiles, "A");
  assert.notEqual(s.tabs[0]!.filed, "A");
});

test("a Space that hasn't arrived yet doesn't refile it", () => {
  const s = start();
  assert.equal(arrangeEverywhere(s, { B: "p1", C: "p2" }).tabs[0]!.filed, "A");
});
