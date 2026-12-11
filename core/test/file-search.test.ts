import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import test from "node:test";
import { parseRemoteResolve, remoteResolveCommand } from "../src/modules/remote-fs.js";
import { FileSearches, localWalker, remoteFindCommand, scoreEntry, type FileSearchState } from "../src/modules/file-search.js";

function tree(): string {
  const top = mkdtempSync(join(tmpdir(), "melon-search-"));
  for (const d of ["src/deep/er", "node_modules/pkg", ".git", ".config", "Reports 2026"]) mkdirSync(join(top, d), { recursive: true });
  for (const f of ["report.md", "src/report-view.tsx", "src/deep/er/old report.txt", "node_modules/pkg/report.js", ".git/report", ".config/report.toml"])
    writeFileSync(join(top, f), "x");
  symlinkSync(top, join(top, "src/loop"));
  return top;
}

async function all(searches: FileSearches, top: string, query: string): Promise<FileSearchState> {
  for (;;) {
    const s = await searches.poll("k", top, () => localWalker(top), query, 100);
    if (s.done) return s;
  }
}

test("finds files and folders at any depth, near and exact names first", async () => {
  const top = tree();
  const searches = new FileSearches();
  try {
    const s = await all(searches, top, "report");
    const paths = s.hits.map((h) => h.path);
    assert.deepEqual([...paths].sort(), [".config/report.toml", "Reports 2026", "node_modules/pkg/report.js", "report.md", "src/deep/er/old report.txt", "src/report-view.tsx"]);
    assert.equal(paths[0], "report.md");
    assert.equal(s.hits.find((h) => h.path === "Reports 2026")?.kind, "dir");
    assert.equal(s.total, 6);
    // The next letters rank the same walk again.
    assert.deepEqual((await all(searches, top, "reportview")).hits.map((h) => h.path), ["src/report-view.tsx"]);
    assert.deepEqual((await all(searches, top, "deep/er")).hits.map((h) => h.path).includes("src/deep/er"), true);
    assert.equal((await all(searches, top, "zzz")).total, 0);
  } finally {
    searches.dispose();
    rmSync(top, { recursive: true, force: true });
  }
});

test("the remote find lists folders with a slash and leaves heavy folders closed", () => {
  const top = tree();
  try {
    const out = execFileSync("/bin/sh", ["-c", remoteFindCommand(top, ".")], { encoding: "utf8" }).split("\n");
    assert.ok(out.includes("./src/deep/er/"));
    assert.ok(out.includes("./src/deep/er/old report.txt"));
    assert.ok(out.includes("./node_modules/"));
    assert.ok(!out.includes("./node_modules/pkg/"));
    assert.ok(!out.some((l) => l.startsWith("./.git")));
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});

test("scoring", () => {
  assert.ok(scoreEntry("a/notes.md", "notes.md") > scoreEntry("notes.md.bak", "notes.md"));
  assert.ok(scoreEntry("my-notes.md", "notes") > scoreEntry("keynotes.md", "notes"));
  assert.ok(scoreEntry("src/notes.md", "notes") > scoreEntry("node_modules/x/notes.md", "notes"));
  assert.ok(scoreEntry("a/b/c/notes.md", "notes") > scoreEntry(".cache/notes.md", "notes"));
  assert.equal(scoreEntry("src/panes/a.ts", "panes"), -1);
  assert.ok(scoreEntry("src/panes/a.ts", "panes/a") > 0);
});

test("a typed remote path resolves to the name listings use", () => {
  const top = tree();
  const at = (path: string) => parseRemoteResolve(execFileSync("/bin/sh", ["-c", remoteResolveCommand(top, path)], { encoding: "utf8" }));
  try {
    assert.deepEqual(at("."), { kind: "dir", path: "." });
    assert.deepEqual(at("src/deep/../deep/er"), { kind: "dir", path: "src/deep/er" });
    assert.deepEqual(at("src/deep/er/old report.txt"), { kind: "file", path: "src/deep/er/old report.txt" });
    assert.equal(at("..")?.kind, "dir");
    assert.ok(at("..")?.path.startsWith("/"));
    assert.equal(at("nope"), null);
  } finally {
    rmSync(top, { recursive: true, force: true });
  }
});
