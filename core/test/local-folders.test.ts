import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { listLocalDir } from "../src/modules/localFolders.js";
import { authorize } from "../src/remote/authz.js";

test("lists a folder's subfolders by name, links to folders included, files not", async () => {
  const root = await mkdtemp(join(tmpdir(), "melon-folders-"));
  try {
    for (const d of ["b10", "b2", ".hidden", "A"]) await mkdir(join(root, d));
    await writeFile(join(root, "file.txt"), "");
    if (process.platform !== "win32") await symlink(join(root, "A"), join(root, "link"));
    const got = await listLocalDir(root);
    assert.equal(got.path, root);
    assert.deepEqual(got.dirs.filter((d) => d !== "link"), [".hidden", "A", "b2", "b10"]);
    if (process.platform !== "win32") assert.ok(got.dirs.includes("link"));
    assert.equal(got.places[0]!.title, "Home");
    await assert.rejects(listLocalDir(join(root, "missing")));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("only this computer's own app may browse its folders", () => {
  assert.doesNotThrow(() => authorize({ kind: "local", tool: null }, "local.listDir"));
  assert.throws(() => authorize({ kind: "local", tool: "files" }, "local.listDir"));
  assert.throws(() => authorize({ kind: "remote", scopes: ["*"] } as never, "local.listDir"));
});
