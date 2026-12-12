import { test } from "node:test";
import assert from "node:assert/strict";
import { ThreadStreamHub, ATTENDED_TTL_MS } from "../src/agents/stream.js";
import type { ThreadRow } from "../src/agents/model.js";

const hub = () => new ThreadStreamHub({ emit() {} } as never, {} as never, { live: () => undefined } as never);
const thread = (over: Partial<ThreadRow> & { internal?: ThreadRow["internal"] } = {}): ThreadRow =>
  ({ threadId: "t1", spaceId: "s", provider: "claude", title: "x", availability: { availability: "melon" }, counts: { pendingRequests: 0, queued: 0 }, lastTurnStatus: "completed", lastSeq: 10, updatedAt: 1, ...over }) as unknown as ThreadRow;

test("a finished turn is unseen until a device has had the thread open since, whatever else changes on it", () => {
  const h = hub();
  const settled = Date.now() - 10_000;
  assert.equal(h.summary(thread({ internal: { settledAt: settled, seenAt: settled - 5_000 } })).unseen, true);
  assert.equal(h.summary(thread({ internal: { settledAt: settled, seenAt: settled + 1 } })).unseen, false);
  // A new title or an import raises the thread's event counter: that is not news.
  assert.equal(h.summary(thread({ lastSeq: 99, internal: { settledAt: settled, seenAt: settled + 1, seenSeq: 10 } })).unseen, false);
  // Never opened anywhere: nothing to be unseen against.
  assert.equal(h.summary(thread({ internal: { settledAt: settled } })).unseen, false);
});

test("a session someone is working in is attended, and what ends while they are at it is read", () => {
  const h = hub();
  const settled = Date.now() - 1_000;
  h.attendedAt = () => Date.now() - 20_000;
  const s = h.summary(thread({ internal: { settledAt: settled, seenAt: settled - 5_000 } }));
  assert.equal(s.attended, true);
  assert.equal(s.unseen, false);
  // They left long before the turn ended: it is unseen, and nobody is at it.
  h.attendedAt = () => settled - ATTENDED_TTL_MS - 5_000;
  const gone = h.summary(thread({ internal: { settledAt: settled, seenAt: settled - ATTENDED_TTL_MS - 9_000 } }));
  assert.equal(gone.attended, undefined);
  assert.equal(gone.unseen, true);
});
