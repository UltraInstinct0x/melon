import { describe, expect, it } from "vitest";
import { FileStore } from "./fileStore.js";
import { READ_CHUNK } from "./filesModel.js";

const SIZE = 3 * READ_CHUNK + 7;

/** A Core with one big file; each piece is answered when the test lets it (or at once). */
function fakeCore(opts: { held?: boolean } = {}) {
  const state = { mtime: 1, size: SIZE, reads: 0, waiting: [] as (() => void)[] };
  const piece = (n: number) => {
    const bytes = new Uint8Array(n).fill(65);
    let s = "";
    for (let i = 0; i < n; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(s);
  };
  const client = {
    call: async (m: string, p: { offset: number; length: number }) => {
      if (m === "fs.stat") return { exists: true, kind: "file", size: state.size, mtime: state.mtime };
      state.reads++;
      if (opts.held) await new Promise<void>((r) => state.waiting.push(r));
      return { dataBase64: piece(Math.max(0, Math.min(p.length, state.size - p.offset))), size: state.size };
    },
  } as never;
  const tick = () => new Promise((r) => setTimeout(r, 5));
  /** Answer pieces until `until` settles. */
  const run = async (until: Promise<unknown>) => {
    let over = false;
    void until.finally(() => (over = true)).catch(() => {});
    while (!over) {
      state.waiting.shift()?.();
      await tick();
    }
  };
  return { state, client, tick, run };
}

describe("FileStore", () => {
  it("reads a file once for everyone who asks, and shows a late one how far it is", async () => {
    const core = fakeCore({ held: true });
    const store = new FileStore(core.client);
    const seen: number[] = [];
    const preview = store.get("s", "big.mov");
    await core.tick();
    core.state.waiting.shift()!();
    await core.tick();
    const download = store.get("s", "big.mov", { onProgress: (done) => seen.push(done) });
    await core.run(Promise.all([preview, download]));
    expect(core.state.reads).toBe(4);
    expect(seen[0]).toBe(READ_CHUNK);
    expect(seen.at(-1)).toBe(SIZE);
    expect((await download).blob).toBe((await preview).blob);
    expect((await preview).blob.size).toBe(SIZE);
    // And again later: kept.
    await store.get("s", "big.mov");
    expect(core.state.reads).toBe(4);
  });

  it("keeps reading while anyone waits, and stops when nobody does", async () => {
    const core = fakeCore({ held: true });
    const store = new FileStore(core.client);
    const one = new AbortController();
    const two = new AbortController();
    const preview = store.get("s", "big.mov", { signal: one.signal });
    const download = store.get("s", "big.mov", { signal: two.signal });
    await core.tick();
    one.abort();
    await expect(preview).rejects.toThrow("cancelled");
    expect(store.stats.reading).toBe(1);
    two.abort();
    await expect(download).rejects.toThrow("cancelled");
    expect(store.stats.reading).toBe(0);
    core.state.waiting.shift()?.();
    await core.tick();
    expect(core.state.reads).toBe(1);
  });

  it("reads a changed file afresh, and forgets a deleted one", async () => {
    const core = fakeCore();
    const store = new FileStore(core.client);
    await store.get("s", "a/big.mov");
    core.state.mtime = 2;
    await store.get("s", "a/big.mov");
    expect(core.state.reads).toBe(8);
    expect(store.stats.kept).toBe(1);
    store.invalidate("s", "a");
    expect(store.stats).toEqual({ reading: 0, kept: 0, bytes: 0 });
  });

  it("stays inside its size", async () => {
    const core = fakeCore();
    const two = new FileStore(core.client, { maxBytes: 2 * SIZE });
    for (const p of ["a", "b", "c"]) await two.get("s", p);
    expect(two.stats).toEqual({ reading: 0, kept: 2, bytes: 2 * SIZE });
    const none = new FileStore(core.client, { maxBytes: 10 });
    await none.get("s", "a");
    expect(none.stats.kept).toBe(0);
  });
});
