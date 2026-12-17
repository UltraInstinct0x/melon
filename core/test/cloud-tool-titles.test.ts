/** Which device may write a tool tab's title: two devices over the real rule, each with its own memory of what it showed. */
import assert from "node:assert/strict";
import { test } from "node:test";
import { normalize, type Seen } from "../src/cloud/records.js";
import type { RecordData } from "../src/cloud/host.js";

function account(title: string, kind = "agents") {
  let record: RecordData = { spaceId: "s", kind, title, order: 1, runId: "r" };
  let now = 1_000_000;
  let writes = 0;
  const device = () => {
    let seen = new Map<string, Seen>();
    return {
      /** This device snapshots its tab showing `shows`. */
      shows(shows: string) {
        now += 1000;
        const rows = { tooltabs: new Map([["t", { ...record, title: shows }]]) };
        const out = normalize(rows, () => record, seen, now).tooltabs!.get("t")!;
        if (out.title !== record.title) writes++;
        record = { ...record, title: out.title };
        return record.title;
      },
      restart() {
        seen = new Map();
      },
    };
  };
  return { A: device(), B: device(), writes: () => writes };
}

test("a device that knows the session's name fills in a generic one, also after a restart", () => {
  const { A, B } = account("Agent");
  B.shows("Agent");
  A.restart();
  assert.equal(A.shows("Fix the login bug"), "Fix the login bug");
  assert.equal(B.shows("Agent"), "Fix the login bug");
});

test("a tool's own name never replaces a session's", () => {
  const { A } = account("Agent");
  A.shows("Fix the login bug");
  assert.equal(A.shows("Agent"), "Fix the login bug");
  A.restart();
  assert.equal(A.shows("Agent"), "Fix the login bug");
});

test("terminals too", () => {
  const { A, B } = account("Terminal", "terminal");
  assert.equal(A.shows("npm run dev"), "npm run dev");
  assert.equal(B.shows("Terminal"), "npm run dev");
});

test("a rename reaches the record from a device that was showing the agreed name", () => {
  const { A } = account("Fix the login bug");
  A.shows("Fix the login bug");
  assert.equal(A.shows("Login"), "Login");
});

test("a device showing an older name says nothing", () => {
  const { A, B } = account("One");
  A.shows("One");
  B.shows("One");
  A.shows("Two");
  assert.equal(B.shows("One"), "Two");
  assert.equal(B.shows("Older still"), "Two");
});

test("two devices that disagree settle after one write instead of taking turns", () => {
  const { A, B, writes } = account("Agent");
  for (let i = 0; i < 200; i++) {
    A.shows("Name on A");
    B.shows("Name on B");
  }
  assert.equal(writes(), 1);
});

test("a page's address is not a name: the tool's name replaces it, and it replaces nothing", () => {
  const { A, B } = account("melon://notes/?note=n_1", "notes");
  assert.equal(A.shows("Notes"), "Notes");
  const c = account("Fix the login bug");
  c.A.shows("Fix the login bug");
  assert.equal(c.A.shows("melon://agents/?run=r"), "Fix the login bug");
  assert.equal(B.shows("Notes"), "Notes");
});
