/**
 * On-demand model files: downloaded from a (fake) models host, checked against pinned hashes, served only when whole.
 * Run: /Volumes/ExternalSSD/tmp/cleanrun.sh node --import tsx test/models.test.ts   (from core/)
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { ModelStore } from "../src/models/store.js";
import type { ModelBundle } from "../src/models/types.js";

const sha = (b: Buffer) => createHash("sha256").update(b).digest("hex");
const a = Buffer.from("alpha".repeat(1000));
const b = Buffer.from("beta".repeat(500));
const bundle: ModelBundle = {
  id: "demo",
  version: "1",
  title: "Demo",
  size: a.length + b.length,
  files: [
    { path: "a.bin", size: a.length, sha256: sha(a) },
    { path: "sub/b.bin", size: b.length, sha256: sha(b) },
  ],
};
let hits = 0;
let corrupt = false;
const server = createServer((req, res) => {
  hits++;
  if (req.url === "/demo/1/a.bin") res.end(corrupt ? Buffer.from("x".repeat(a.length)) : a);
  else if (req.url === "/demo/1/sub/b.bin") res.end(b);
  else {
    res.statusCode = 404;
    res.end();
  }
});
await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
const base = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
const dirs: string[] = [];
const mk = () => {
  const dir = mkdtempSync(join(tmpdir(), "models-"));
  dirs.push(dir);
  return { dir, store: new ModelStore({ dir, bundles: [bundle], base }) };
};
after(() => {
  server.close();
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});

test("downloads, verifies and serves only a whole bundle", async () => {
  const { dir, store } = mk();
  assert.equal(store.status("demo").state, "missing");
  assert.equal(store.filePath("demo", "a.bin"), null);
  store.ensure("demo");
  await store.settled("demo");
  const st = store.status("demo");
  assert.equal(st.state, "ready");
  assert.equal(st.received, bundle.size);
  const p = store.filePath("demo", "sub/b.bin");
  assert.ok(p && readFileSync(p).equals(b));
  assert.ok(p!.startsWith(dir));
});

test("refuses paths outside the bundle", async () => {
  const { store } = mk();
  store.ensure("demo");
  await store.settled("demo");
  for (const bad of ["../x", "/etc/passwd", "a.bin/../../x", "missing.bin"]) assert.equal(store.filePath("demo", bad), null, bad);
  assert.equal(store.filePath("nope", "a.bin"), null);
});

test("a file that doesn't match its hash is rejected, not kept", async () => {
  const { store } = mk();
  corrupt = true;
  store.ensure("demo");
  await store.settled("demo");
  corrupt = false;
  const st = store.status("demo");
  assert.equal(st.state, "error");
  assert.match(st.error ?? "", /didn't download correctly/);
  assert.equal(store.filePath("demo", "a.bin"), null);
  // Trying again fetches it properly.
  store.ensure("demo");
  await store.settled("demo");
  assert.equal(store.status("demo").state, "ready");
});

test("a second ensure on a ready bundle fetches nothing", async () => {
  const { store } = mk();
  store.ensure("demo");
  await store.settled("demo");
  const before = hits;
  store.ensure("demo");
  assert.equal(hits, before);
});

test("files already on disk are reused after an interrupted download", async () => {
  const { dir, store } = mk();
  store.ensure("demo");
  await store.settled("demo");
  rmSync(join(dir, "demo", "1", ".complete"));
  const before = hits;
  const again = new ModelStore({ dir, bundles: [bundle], base });
  again.ensure("demo");
  await again.settled("demo");
  assert.equal(again.status("demo").state, "ready");
  assert.equal(hits, before, "nothing fetched again");
});
