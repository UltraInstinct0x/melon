import { test } from "node:test";
import assert from "node:assert/strict";
import { folderDialogCommands, freeName } from "../src/modules/fs-export.js";

test("a free name is kept, a taken one counts up", async () => {
  const taken = new Set(["a.pdf", "a (1).pdf", "dir"]);
  const ex = async (n: string) => taken.has(n);
  assert.equal(await freeName("b.pdf", ex), "b.pdf");
  assert.equal(await freeName("a.pdf", ex), "a (2).pdf");
  assert.equal(await freeName("dir", ex), "dir (1)");
});

test("each platform has a dialog command and quotes the title", () => {
  assert.equal(folderDialogCommands("darwin", 'Say "hi"', "/Users/x/Downloads")[0]!.command, "osascript");
  assert.match(folderDialogCommands("darwin", 'Say "hi"', "/x")[0]!.args.join(" "), /Say \\"hi\\"/);
  assert.equal(folderDialogCommands("win32", "It's", "C:\\x")[0]!.command, "powershell.exe");
  assert.match(folderDialogCommands("win32", "It's", "C:\\x")[0]!.args.at(-1)!, /It''s/);
  assert.deepEqual(folderDialogCommands("linux", "t", "/x").map((c) => c.command), ["zenity", "kdialog"]);
});

import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fsModule } from "../src/modules/fs.js";

test("saveToFolder copies files and folders under free names, and refuses a folder nobody picked", async () => {
  const root = mkdtempSync(join(tmpdir(), "melon-save-src-"));
  const dest = mkdtempSync(join(tmpdir(), "melon-save-dst-"));
  try {
    writeFileSync(join(root, "a.mp4"), "video");
    mkdirSync(join(root, "docs/inner"), { recursive: true });
    writeFileSync(join(root, "docs/inner/n.txt"), "note");
    writeFileSync(join(dest, "a.mp4"), "already here");
    const space = { id: "s", folder: { path: root } };
    const ctx = {
      bus: { emit: () => {}, subscribe: () => () => {} },
      requireSpace: async () => space,
      spaceRoot: () => root,
      resolveInSpace: (_s: unknown, p: string) => join(root, p),
      spacePath: (_s: unknown, p: string) => p,
    };
    const h = fsModule(ctx as never).handlers as Record<string, (p: unknown) => Promise<{ name?: string; path?: string | null }>>;
    await assert.rejects(h["fs.saveToFolder"]!({ spaceId: "s", path: "a.mp4", dest }), /Choose the folder again/);
    // Pretend the dialog chose `dest` (the dialog itself needs a person).
    const { __pick } = await import("../src/modules/fs.js");
    __pick(dest);
    assert.equal((await h["fs.saveToFolder"]!({ spaceId: "s", path: "a.mp4", dest })).name, "a (1).mp4");
    assert.equal(readFileSync(join(dest, "a.mp4"), "utf8"), "already here");
    assert.equal(readFileSync(join(dest, "a (1).mp4"), "utf8"), "video");
    assert.equal((await h["fs.saveToFolder"]!({ spaceId: "s", path: "docs", dest })).name, "docs");
    assert.equal(readFileSync(join(dest, "docs/inner/n.txt"), "utf8"), "note");
    assert.equal(existsSync(join(dest, "docs.melon-part")), false);
  } finally {
    rmSync(root, { recursive: true, force: true });
    rmSync(dest, { recursive: true, force: true });
  }
});

test("downloadLink hands out a link that reads the file in pieces, and refuses a folder", async () => {
  const root = mkdtempSync(join(tmpdir(), "melon-dl-"));
  try {
    writeFileSync(join(root, "clip.mp4"), "0123456789");
    mkdirSync(join(root, "dir"));
    const runtime: Record<string, unknown> = {};
    const ctx = {
      bus: { emit: () => {}, subscribe: () => () => {} },
      runtime,
      requireSpace: async () => ({ id: "s", folder: { path: root } }),
      spaceRoot: () => root,
      resolveInSpace: (_s: unknown, p: string) => join(root, p),
      spacePath: (_s: unknown, p: string) => p,
    };
    const h = fsModule(ctx as never).handlers as Record<string, (p: unknown) => Promise<{ url: string; name: string; size: number }>>;
    const l = await h["fs.downloadLink"]!({ spaceId: "s", path: "clip.mp4" });
    assert.equal(l.name, "clip.mp4");
    assert.equal(l.size, 10);
    assert.match(l.url, /^\/__melon\/dl\/[0-9a-f]{64}$/);
    const f = (runtime as { fileDownload: (t: string) => { read: (o: number, n: number) => Promise<Buffer> } | undefined }).fileDownload(l.url.split("/").pop()!);
    assert.equal((await f!.read(3, 4)).toString(), "3456");
    assert.equal((runtime as { fileDownload: (t: string) => unknown }).fileDownload("nope"), undefined);
    await assert.rejects(h["fs.downloadLink"]!({ spaceId: "s", path: "dir" }), /Only a file/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
