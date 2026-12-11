#!/usr/bin/env node
/**
 * A scripted `codex` for tests: `codex app-server` speaks newline-delimited JSON-RPC over stdio like the real one, signed
 * in as a fake account, with no network. Pairs with fake-claude.mjs (tooling/fake-agents/README.md).
 * What a turn does depends on the prompt, as for the fake Claude: "[write]" writes a file (patch + approval), "[bash]"
 * runs a command (approval), "[slow]" streams until interrupted, "[fail]" fails; an image input is described.
 * FAKE_CODEX_LOG=<file> appends every message received; FAKE_CODEX_SPEED=<n> scales the delays.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, resolve } from "node:path";
import { createInterface } from "node:readline";

const argv = process.argv.slice(2);
if (argv.includes("--version") || argv.includes("-V")) {
  console.log("codex-cli 0.9.9");
  process.exit(0);
}
if (argv[0] !== "app-server") {
  console.error("fake codex: only `app-server` is supported");
  process.exit(2);
}
const speed = Number(process.env.FAKE_CODEX_SPEED) || 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * speed));
const log = (o) => process.env.FAKE_CODEX_LOG && appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify(o) + "\n");
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const notify = (method, params) => send({ method, params });

let threadId = randomUUID();
let cwd = process.cwd();
let policy = "untrusted";
let turnN = 0;
let turn = null; // { id, aborted, steers, wake }
let nextServerId = 1000;
const answers = new Map();

const chunks = (text, n) => {
  const size = Math.max(1, Math.ceil(text.length / n));
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [""];
};
const abs = (p) => (isAbsolute(p) ? p : resolve(cwd, p));
const shell = (command) =>
  new Promise((res) =>
    execFile(process.platform === "win32" ? "cmd.exe" : "/bin/sh", process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command], { cwd, timeout: 20000, windowsHide: true }, (err, stdout, stderr) =>
      res({ out: String(stdout ?? "") + String(stderr ?? ""), code: err ? (typeof err.code === "number" ? err.code : 1) : 0 }),
    ),
  );
const thread = () => ({ id: threadId, path: null, cwd, turns: [] });

function serverRequest(method, params) {
  const id = nextServerId++;
  send({ id, method, params });
  return new Promise((r) => answers.set(id, r));
}
const needsApproval = () => policy !== "never" && policy !== "on-failure";

async function agentMessage(text, delay = 50) {
  const id = "m" + randomUUID().slice(0, 8);
  const p = { threadId, turnId: turn.id };
  notify("item/started", { ...p, item: { type: "agentMessage", id, text: "", phase: null } });
  for (const part of chunks(text, 6)) {
    if (turn.aborted) break;
    notify("item/agentMessage/delta", { ...p, itemId: id, delta: part });
    await sleep(delay);
  }
  notify("item/completed", { ...p, item: { type: "agentMessage", id, text, phase: null } });
}

async function reasoning(text) {
  const id = "r" + randomUUID().slice(0, 8);
  const p = { threadId, turnId: turn.id };
  notify("item/started", { ...p, item: { type: "reasoning", id, summary: [], content: [] } });
  for (const part of chunks(text, 4)) {
    notify("item/reasoning/summaryTextDelta", { ...p, itemId: id, delta: part, summaryIndex: 0 });
    await sleep(40);
  }
  notify("item/completed", { ...p, item: { type: "reasoning", id, summary: [text], content: [] } });
}

async function command(cmd) {
  const id = "c" + randomUUID().slice(0, 8);
  const p = { threadId, turnId: turn.id };
  const item = { type: "commandExecution", id, command: cmd, cwd, status: "inProgress", commandActions: [], aggregatedOutput: null, exitCode: null, durationMs: null };
  notify("item/started", { ...p, item });
  if (needsApproval()) {
    const a = await Promise.race([serverRequest("item/commandExecution/requestApproval", { ...p, itemId: id, command: cmd, cwd, reason: "Run a command", startedAtMs: Date.now(), environmentId: null, kind: "command" }), new Promise((r) => (turn.wake = () => r({ decision: "cancel" })))]);
    turn.wake = null;
    const d = typeof a?.decision === "string" ? a.decision : "decline";
    if (!d.startsWith("accept")) {
      notify("item/completed", { ...p, item: { ...item, status: "declined", exitCode: null, aggregatedOutput: "", durationMs: 1 } });
      return false;
    }
  }
  const t0 = Date.now();
  const r = await shell(cmd);
  notify("item/commandExecution/outputDelta", { ...p, itemId: id, delta: r.out });
  notify("item/completed", { ...p, item: { ...item, status: r.code === 0 ? "completed" : "failed", exitCode: r.code, aggregatedOutput: r.out, durationMs: Date.now() - t0 } });
  return true;
}

async function writeFile(path, content) {
  const id = "f" + randomUUID().slice(0, 8);
  const p = { threadId, turnId: turn.id };
  const change = { path: abs(path), kind: { type: "add", move_path: null }, diff: content.split("\n").filter(Boolean).map((l) => "+" + l).join("\n") + "\n" };
  notify("item/started", { ...p, item: { type: "fileChange", id, changes: [], status: "inProgress" } });
  notify("item/fileChange/patchUpdated", { ...p, itemId: id, changes: [change] });
  if (needsApproval()) {
    const a = await Promise.race([serverRequest("item/fileChange/requestApproval", { ...p, itemId: id, reason: "Write a file" }), new Promise((r) => (turn.wake = () => r({ decision: "cancel" })))]);
    turn.wake = null;
    if (!(typeof a?.decision === "string" && a.decision.startsWith("accept"))) {
      notify("item/completed", { ...p, item: { type: "fileChange", id, changes: [change], status: "declined" } });
      return false;
    }
  }
  mkdirSync(dirname(abs(path)), { recursive: true });
  writeFileSync(abs(path), content);
  notify("item/completed", { ...p, item: { type: "fileChange", id, changes: [change], status: "completed" } });
  notify("turn/diff/updated", { ...p, diff: `diff --git a/${path} b/${path}\nnew file mode 100644\n--- /dev/null\n+++ b/${path}\n@@ -0,0 +1 @@\n${change.diff}` });
  return true;
}

async function play(input) {
  const text = (input ?? []).filter((i) => i.type === "text").map((i) => i.text).join("\n");
  const images = (input ?? []).filter((i) => i.type === "image" || i.type === "localImage");
  const t0 = Date.now();
  let status = "completed";
  let error = null;
  try {
    if (/\[fail\]/i.test(text)) throw new Error("The model is overloaded (fake)");
    await reasoning("Reading the request and deciding what to run. ");
    if (images.length) await agentMessage(`I can see ${images.length} image${images.length > 1 ? "s" : ""}.`);
    else if (/\[slow\]/i.test(text)) {
      for (let n = 1; n <= 40 && !turn.aborted && !turn.steers.length; n++) {
        await agentMessage(`Step ${n} of 40 done. `, 80);
        await sleep(1500);
      }
    } else {
      if (/\[bash\]/i.test(text) || /\[write\]/i.test(text)) await command("echo from-fake-codex");
      if (/\[write\]/i.test(text) && !turn.aborted) await writeFile("fake-codex-notes.txt", "alpha\nsecond line\n");
      if (!turn.aborted) await agentMessage(`Done. You said: ${text.replace(/\s+/g, " ").slice(0, 120)}`);
    }
    for (const s of turn.steers) if (!turn.aborted) await agentMessage(`Noted your follow-up: ${s.slice(0, 80)}`);
  } catch (e) {
    status = "failed";
    error = { message: String(e.message ?? e) };
  }
  if (turn.aborted) status = "interrupted";
  const id = turn.id;
  turn = null;
  notify("thread/tokenUsage/updated", { threadId, turnId: id, tokenUsage: { total: { totalTokens: 1500, inputTokens: 1200, cachedInputTokens: 800, outputTokens: 300, reasoningOutputTokens: 50 }, last: { totalTokens: 1500, inputTokens: 1200, cachedInputTokens: 800, outputTokens: 300, reasoningOutputTokens: 50 }, modelContextWindow: 200000 } });
  notify("turn/completed", { threadId, turn: { id, items: [], status, error, durationMs: Date.now() - t0 } });
}

createInterface({ input: process.stdin }).on("line", (line) => {
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  log(msg);
  if (msg.method === undefined && msg.id !== undefined) {
    answers.get(msg.id)?.(msg.result ?? { error: msg.error });
    answers.delete(msg.id);
    return;
  }
  const reply = (result) => msg.id !== undefined && send({ id: msg.id, result });
  const fail = (code, message) => send({ id: msg.id, error: { code, message } });
  const p = msg.params ?? {};
  switch (msg.method) {
    case "initialize":
      return reply({ userAgent: "fake-codex/0.9.9", codexHome: process.env.CODEX_HOME ?? "" });
    case "initialized":
      return;
    case "account/read":
      return reply({ account: { type: "chatgpt", email: "fake@example.test", planType: "pro" }, requiresOpenaiAuth: false });
    case "account/rateLimits/read":
      return reply({ rateLimits: { limitId: "codex", primary: { usedPercent: 12, windowDurationMins: 300, resetsAt: 1900000000 } } });
    case "model/list":
      return reply({ data: [{ id: "gpt-5.5-fake", model: "gpt-5.5-fake", displayName: "Fake Codex", description: "Scripted", isDefault: true, defaultReasoningEffort: "medium", supportedReasoningEfforts: [{ reasoningEffort: "low" }, { reasoningEffort: "medium" }, { reasoningEffort: "high" }] }], nextCursor: null });
    case "thread/start":
    case "thread/resume":
    case "thread/fork":
      if (p.cwd) cwd = p.cwd;
      if (p.approvalPolicy) policy = p.approvalPolicy;
      if (msg.method === "thread/resume" && p.threadId) threadId = p.threadId;
      if (msg.method === "thread/start") threadId = randomUUID();
      reply({ thread: thread(), model: "gpt-5.5-fake", cwd, approvalPolicy: policy });
      return notify("thread/started", { thread: thread() });
    case "turn/start": {
      if (p.cwd) cwd = p.cwd;
      if (p.approvalPolicy) policy = p.approvalPolicy;
      const id = `turn-${++turnN}`;
      turn = { id, aborted: false, steers: [], wake: null };
      reply({ turn: { id, items: [], status: "inProgress", error: null } });
      notify("turn/started", { threadId, turn: { id, items: [], status: "inProgress", error: null } });
      notify("item/started", { threadId, turnId: id, item: { type: "userMessage", id: "u-" + id, clientId: p.clientUserMessageId ?? null, content: p.input ?? [] } });
      void play(p.input);
      return;
    }
    case "turn/steer":
      if (!turn || p.expectedTurnId !== turn.id) return fail(-32600, `expected active turn ${p.expectedTurnId} but found ${turn?.id ?? "none"}`);
      reply({ turnId: turn.id });
      notify("item/started", { threadId, turnId: turn.id, item: { type: "userMessage", id: `u-${Date.now()}`, clientId: p.clientUserMessageId ?? null, content: p.input } });
      turn.steers.push((p.input ?? []).map((i) => i.text ?? "").join(" "));
      return;
    case "turn/interrupt":
      reply({});
      if (turn) {
        turn.aborted = true;
        turn.wake?.();
      }
      return;
    case "thread/unsubscribe":
      return reply({ status: "unsubscribed" });
    case "thread/compact/start":
      return reply({});
    default:
      return fail(-32601, `unknown method ${msg.method}`);
  }
});
