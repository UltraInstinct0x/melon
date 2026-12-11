import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { test } from "node:test";
import type { ProviderEvent } from "@melon/types";
import { grokSignOut, probeGrok, setGrokCredentialStore, setGrokSdkModule, startGrokSignIn } from "../src/grok/account.js";
import { grokSelection } from "../src/grok/model.js";
import { GrokRuntime, grokPolicy } from "../src/grok/runtime.js";

const sdkModule = fileURLToPath(new URL("./fixtures/fake-cursor-sdk.mjs", import.meta.url));
let saved: string | null = null;
setGrokCredentialStore({ load: () => saved, save: (v) => void (saved = v), clear: () => void (saved = null) });
setGrokSdkModule(sdkModule);

const until = async (rt: { events: AsyncIterable<ProviderEvent> }, all: ProviderEvent[], t: ProviderEvent["t"]) => {
  const it = rt.events[Symbol.asyncIterator]();
  for (;;) {
    const { value, done } = await it.next();
    if (done) throw new Error(`stream ended before ${t}`);
    all.push(value);
    if (value.t === t) return value;
  }
};
const text = (all: ProviderEvent[]) => all.flatMap((e) => (e.t === "item.append" && e.kind === "text" ? [e.text] : [])).join("");

test("grok: signed out, then browser sign-in gives the account's models", async () => {
  assert.equal((await probeGrok({})).health.auth, "unauthenticated");
  let done!: () => void;
  const finished = new Promise<void>((r) => (done = r));
  assert.equal(await startGrokSignIn(() => done()), "https://cursor.test/login");
  await finished;
  const probe = await probeGrok({});
  assert.equal(probe.health.status, "ready");
  assert.equal(probe.health.account?.email, "dev@example.com");
  assert.deepEqual(probe.models.map((m) => m.id), ["cursor:auto", "cursor:composer-2"]);
  assert.deepEqual(probe.models[1]!.efforts, ["low", "high"]);
  assert.equal((await probeGrok({ CURSOR_API_KEY: "bad" })).health.auth, "unauthenticated");
});

test("grok: permission modes map to auto-review and sandbox", () => {
  assert.deepEqual(grokPolicy("bypassPermissions", "darwin"), { autoReview: false, sandbox: false, mode: "agent" });
  assert.deepEqual(grokPolicy("acceptEdits", "darwin"), { autoReview: false, sandbox: true, mode: "agent" });
  assert.deepEqual(grokPolicy("plan", "darwin"), { autoReview: true, sandbox: true, mode: "plan" });
  assert.equal(grokPolicy("auto", "win32").sandbox, false);
});

test("grok: selection sends every parameter, effort picked and fast off", () => {
  const catalog = [{ id: "composer-2", displayName: "C", parameters: [{ id: "effort", values: [{ value: "low" }, { value: "high" }] }, { id: "fast", values: [{ value: "true" }] }], variants: [] }];
  assert.deepEqual(grokSelection("cursor:composer-2", "high", catalog), { id: "composer-2", params: [{ id: "effort", value: "high" }, { id: "fast", value: "false" }] });
  assert.deepEqual(grokSelection("auto", undefined, []), { id: "default" });
});

test("grok: a turn streams, steers, fails and cancels; a mode change reopens the same agent", async () => {
  const rt = await GrokRuntime.open({ mode: "start", cwd: process.cwd(), permissionMode: "auto", host: { sdkModule } });
  let all: ProviderEvent[] = [];
  rt.dispatch({ turnId: "t1", text: "hi", promptUuid: "p1" });
  const settled = await until(rt, all, "turn.settled");
  assert.equal(settled.t === "turn.settled" && settled.outcome, "completed");
  assert.equal(settled.t === "turn.settled" && settled.usage?.inputTokens, 10);
  assert.match(text(all), /agent=agent-new mode=agent sandbox=true review=true force=false/);
  const shell = all.find((e) => e.t === "item.update" && e.payload?.command === "ls");
  assert.equal(shell?.t === "item.update" && shell.status, "completed");
  assert.ok(all.some((e) => e.t === "command.output" && e.chunk === "a.txt\n"));

  await rt.configure({ permissionMode: "bypassPermissions" });
  all = [];
  rt.dispatch({ turnId: "t2", text: "fail", promptUuid: "p2" });
  const failed = await until(rt, all, "turn.settled");
  assert.equal(failed.t === "turn.settled" && failed.outcome, "failed");
  assert.equal(failed.t === "turn.settled" && failed.failure?.kind, "usage_limit");
  assert.match(text(all), /agent=agent-new mode=agent sandbox=false review=false force=true/);

  all = [];
  rt.dispatch({ turnId: "t3", text: "wait", promptUuid: "p3" });
  await rt.steer("more", "p4");
  assert.equal((await until(rt, all, "turn.settled") as { outcome: string }).outcome, "completed");
  assert.match(text(all), /steered: more/);

  all = [];
  rt.dispatch({ turnId: "t4", text: "wait", promptUuid: "p5" });
  await until(rt, all, "item.append");
  await rt.interrupt();
  assert.equal((await until(rt, all, "turn.settled") as { outcome: string }).outcome, "interrupted");
  await rt.release();
  grokSignOut();
});
