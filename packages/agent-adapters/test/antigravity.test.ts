import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type { ProviderEvent } from "@melon/types";
import { probeAntigravity, setAntigravityHome } from "../src/antigravity/account.js";
import { installAntigravity, parseAntigravityRelease, versionAtLeast } from "../src/antigravity/install.js";
import { lineDiff } from "../src/antigravity/map.js";
import { AntigravityRuntime } from "../src/antigravity/runtime.js";

const fake = fileURLToPath(new URL("./fixtures/fake-agy.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "melon-agy-"));
const spawnOverride = { command: process.execPath, args: [fake] };

const reader = (rt: AntigravityRuntime) => {
  const it = rt.events[Symbol.asyncIterator]();
  const all: ProviderEvent[] = [];
  return {
    all,
    async until(t: ProviderEvent["t"]) {
      for (;;) {
        const { value, done } = await it.next();
        if (done) throw new Error(`stream ended before ${t}`);
        all.push(value);
        if (value.t === t) return value;
      }
    },
  };
};

const open = (permissionMode: string, model?: string) =>
  AntigravityRuntime.open({ mode: "start", cwd: dir, geminiHome: join(dir, "profile"), binary: "agy", spawnOverride, permissionMode, ...(model ? { model } : {}) });

test("antigravity: the probe reports sign-in and the account's models", async () => {
  setAntigravityHome(dir, spawnOverride);
  const ok = await probeAntigravity();
  assert.equal(ok.health.status, "ready");
  assert.deepEqual(ok.models.map((m) => m.id), ["antigravity:default", "antigravity:gemini-pro", "antigravity:gemini-flash"]);
  const out = await probeAntigravity({ ...process.env, FAKE_AGY: "signed-out" });
  assert.equal(out.health.auth, "unauthenticated");
  assert.match(out.signInCommand!, /sign-in\.sh/);
});

test("antigravity: a permission request becomes an approval, and its answer reaches the agent", async () => {
  const rt = await open("default", "antigravity:gemini-flash");
  const r = reader(rt);
  rt.dispatch({ turnId: "t1", text: "hi", promptUuid: "p1" });
  const req = await r.until("request");
  assert.ok(req.t === "request" && req.kind === "approval");
  assert.equal(req.payload.tool, "Bash");
  await rt.respond(req.requestId, { decision: "deny" });
  const settled = await r.until("turn.settled");
  assert.equal(settled.t === "turn.settled" && settled.outcome, "completed");
  assert.ok(r.all.some((e) => e.t === "item.append" && e.text.includes("model=gemini-flash")));
  assert.ok(r.all.some((e) => e.t === "item.update" && e.payload?.output === "answered no"));
  await rt.release();
});

test("antigravity: full access answers by itself; Stop cancels the turn", async () => {
  const rt = await open("bypassPermissions");
  const r = reader(rt);
  rt.dispatch({ turnId: "t1", text: "hi", promptUuid: "p1" });
  await r.until("turn.settled");
  assert.ok(!r.all.some((e) => e.t === "request"));
  assert.ok(r.all.some((e) => e.t === "item.update" && e.payload?.output === "answered once"));

  rt.dispatch({ turnId: "t2", text: "wait", promptUuid: "p2" });
  await r.until("item.append");
  await rt.interrupt();
  const settled = await r.until("turn.settled");
  assert.equal(settled.t === "turn.settled" && settled.outcome, "interrupted");
  await rt.release();
});

test("antigravity: an unlisted model is refused", async () => {
  await assert.rejects(open("auto", "antigravity:nope"), /model isn.t available/);
});

test("antigravity: release rules, versions and line diffs", async () => {
  const url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.22-9/darwin-arm/cli_mac_arm64.tar.gz";
  const sha512 = "a".repeat(128);
  assert.equal(parseAntigravityRelease({ version: "1.5.22", url, sha512 }, "darwin", "arm64")?.format, "tar.gz");
  assert.equal(parseAntigravityRelease({ version: "1.5.22", url: url.replace("storage.googleapis.com", "evil.test"), sha512 }, "darwin", "arm64"), null);
  assert.ok(versionAtLeast("1.5.1"));
  assert.ok(!versionAtLeast("1.4.9"));
  assert.deepEqual(lineDiff("a\nb\nc\n", "a\nB\nc\n"), { add: 1, del: 1, diff: "@@ -2,1 +2,1 @@\n-b\n+B" });
});

test("antigravity: the download is checked against Google's checksum", { skip: process.platform === "win32" }, async () => {
  const src = mkdtempSync(join(tmpdir(), "melon-agy-src-"));
  writeFileSync(join(src, "antigravity"), "#!/bin/sh\necho 1.5.22\n", { mode: 0o755 });
  execFileSync("tar", ["-czf", join(src, "a.tgz"), "-C", src, "antigravity"]);
  const bytes = readFileSync(join(src, "a.tgz"));
  const url = "https://storage.googleapis.com/antigravity-public/antigravity-cli/1.5.22-9/darwin-arm/cli_mac_arm64.tar.gz";
  const fetchWith = (sha512: string) => (async (u: string) => (u.endsWith(".json") ? Response.json({ version: "1.5.22", url, sha512 }) : new Response(bytes))) as typeof fetch;
  const target = mkdtempSync(join(tmpdir(), "melon-agy-dest-"));
  await assert.rejects(installAntigravity(target, { fetch: fetchWith("b".repeat(128)), platform: "darwin", arch: "arm64" }), /checksum/);
  const done = await installAntigravity(target, { fetch: fetchWith(createHash("sha512").update(bytes).digest("hex")), platform: "darwin", arch: "arm64" });
  assert.equal(done.version, "1.5.22");
  assert.ok(existsSync(done.path));
});
