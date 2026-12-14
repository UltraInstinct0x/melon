import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fsModule } from "../src/modules/fs.js";
import { coalesceFsEvents, isBigTree, removeInWorker, removePath } from "../src/modules/fs-delete.js";

function tree(root: string, dirs: number, files: number): void {
  for (let d = 0; d < dirs; d++) {
    const dir = join(root, `g${d % 5}`, `d${d}`);
    mkdirSync(dir, { recursive: true });
    for (let f = 0; f < files; f++) writeFileSync(join(dir, `f${f}`), "x");
  }
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("a burst of file events is told once per folder", () => {
  const few = [{ t: "unlink" as const, path: "a/b" }];
  assert.equal(coalesceFsEvents(few), few);
  const many = Array.from({ length: 900 }, (_, i) => ({ t: "unlink" as const, path: i % 3 ? `a/f${i}` : `f${i}` }));
  assert.deepEqual(coalesceFsEvents(many).map((e) => e.path).sort(), ["./.", "a/."]);
});

test("removing a folder removes a link inside it, not what it points to", async () => {
  const root = mkdtempSync(join(tmpdir(), "melon-rm-"));
  try {
    mkdirSync(join(root, "keep"));
    writeFileSync(join(root, "keep/file"), "x");
    for (const remove of [removePath, removeInWorker]) {
      mkdirSync(join(root, "gone/sub dir"), { recursive: true });
      writeFileSync(join(root, "gone/sub dir/-rf"), "x");
      symlinkSync(join(root, "keep"), join(root, "gone/link"));
      await remove(join(root, "gone"));
      assert.equal(existsSync(join(root, "gone")), false);
      assert.equal(existsSync(join(root, "keep/file")), true);
    }
    symlinkSync(join(root, "keep"), join(root, "alias"));
    await removePath(join(root, "alias"));
    assert.equal(existsSync(join(root, "keep/file")), true);
    await removePath(join(root, "never-there"));
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});

test("deleting a big folder sends one event, keeps the Core answering, and watching goes on", async () => {
  const root = mkdtempSync(join(tmpdir(), "melon-bigdel-"));
  tree(join(root, "big"), 100, 30);
  mkdirSync(join(root, "other"));
  assert.equal(await isBigTree(join(root, "big")), true);
  assert.equal(await isBigTree(join(root, "other")), false);
  const events: { t: string; path: string }[] = [];
  const space = { id: "s", folder: { path: root } };
  const ctx = {
    bus: { emit: (_n: string, p: { event: { t: string; path: string } }) => events.push(p.event), subscribe: () => () => {} },
    requireSpace: async () => space,
    spaceRoot: () => root,
    resolveInSpace: (_s: unknown, p: string) => join(root, p),
    spacePath: (_s: unknown, p: string) => p.slice(root.length + 1) || ".",
  };
  const fs = fsModule(ctx as never);
  await fs.init?.();
  const h = fs.handlers as Record<string, (p: unknown) => Promise<unknown>>;
  try {
    await h["fs.tree"]!({ spaceId: "s", dir: "." });
    await sleep(1500);
    events.length = 0;
    let listed = false;
    const both = Promise.all([h["fs.delete"]!({ spaceId: "s", path: "big" }), h["fs.delete"]!({ spaceId: "s", path: "big" })]);
    void h["fs.tree"]!({ spaceId: "s", dir: "other" }).then(() => (listed = true));
    await both;
    assert.equal(listed, true, "another listing was answered while the delete ran");
    assert.equal(existsSync(join(root, "big")), false);
    await sleep(1500);
    assert.ok(events.filter((e) => e.path === "big" && e.t === "unlink").length >= 1);
    assert.ok(events.length <= 3, `${events.length} events`);
    events.length = 0;
    writeFileSync(join(root, "other/new"), "x");
    for (let i = 0; i < 100 && !events.some((e) => e.path === "other/new"); i++) await sleep(100);
    assert.ok(events.some((e) => e.path === "other/new"), "the watcher is back");
  } finally {
    await fs.dispose?.();
    rmSync(root, { recursive: true, force: true });
  }
});
