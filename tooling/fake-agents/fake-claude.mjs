#!/usr/bin/env node
/**
 * A scripted Claude Code CLI for tests: speaks the stream-json wire protocol the Agent SDK drives (control requests,
 * command lifecycle, stream events, assistant/user frames, results), with no network and no sign-in, so the whole agent
 * stack (SDK -> Core runtime -> shell -> pane) can be exercised on a machine that has no Claude account.
 *
 * Put it where `claude` is found (see tooling/fake-agents/README.md). What a turn does depends on the prompt:
 *   (any text)        thinking, a streamed answer, a Read call, and a final line
 *   "[write]"         a Write call (asks for approval unless the permission mode allows edits)
 *   "[bash]"          a Bash call (asks for approval unless bypassPermissions)
 *   "[edit]"          Write, Edit and Bash in one turn
 *   "[slow]"          streams for about a minute, until interrupted (queue, steer and Stop tests)
 *   "[fail]"          the turn fails with an API error
 *   an image block    the answer says an image of that type and size arrived
 * A message that arrives during a turn is a steer: it is read ("started") and folded into the rest of the answer.
 * FAKE_CLAUDE_LOG=<file> appends every frame received, as JSON lines; FAKE_CLAUDE_SPEED=<n> scales the delays.
 */
import { appendFileSync, mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { createInterface } from "node:readline";

const argv = process.argv.slice(2);
const VERSION = "2.1.331";
if (argv.includes("--version") || argv.includes("-v")) {
  console.log(`${VERSION} (Claude Code)`);
  process.exit(0);
}
const arg = (name) => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
let permissionMode = arg("--permission-mode") ?? "default";
let model = arg("--model") ?? "claude-sonnet-5-5";
const sessionId = arg("--session-id") ?? arg("--resume") ?? randomUUID();
const speed = Number(process.env.FAKE_CLAUDE_SPEED) || 1;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms * speed));
const log = (o) => process.env.FAKE_CLAUDE_LOG && appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify(o) + "\n");
const send = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const frame = (o) => send({ ...o, session_id: sessionId, uuid: randomUUID() });

// ---- control requests (both directions) ------------------------------------------------------------------------------

const waiting = new Map(); // request_id -> resolve (answers to the requests we send)
let stopHookIds = [];
function ask(request) {
  const request_id = randomUUID();
  send({ type: "control_request", request_id, request });
  return new Promise((r) => waiting.set(request_id, r));
}

const MODELS = [
  { value: "default", displayName: "Default (recommended)", description: "Fake Claude", supportedEffortLevels: ["low", "medium", "high"] },
  { value: "sonnet", displayName: "Sonnet", description: "Fake Sonnet", supportedEffortLevels: ["low", "medium", "high"] },
  { value: "haiku", displayName: "Haiku", description: "Fake Haiku" },
];
const COMMANDS = [
  { name: "compact", description: "Summarize the conversation", argumentHint: "" },
  { name: "review", description: "Review a pull request", argumentHint: "" },
];

function handleControl(msg) {
  const { request_id: id, request: r } = msg;
  const ok = (response = {}) => send({ type: "control_response", response: { subtype: "success", request_id: id, response } });
  switch (r.subtype) {
    case "initialize":
      stopHookIds = (r.hooks?.Stop ?? []).flatMap((m) => m.hookCallbackIds ?? []);
      return ok({
        commands: COMMANDS,
        agents: [],
        output_style: "default",
        available_output_styles: ["default"],
        models: MODELS,
        account: { email: "fake@example.test", subscriptionType: "max", apiProvider: "firstParty", tokenSource: "claude.ai" },
      });
    case "interrupt":
      ok({ still_queued: [], cancelled: [] });
      return interrupt();
    case "set_permission_mode":
      permissionMode = r.mode ?? permissionMode;
      return ok();
    case "set_model":
      model = r.model ?? model;
      return ok();
    case "cancel_async_message":
      return ok({ cancelled: false });
    default:
      return ok();
  }
}

// ---- a turn ---------------------------------------------------------------------------------------------------------------

let turn = null; // { aborted, steers: [] }
const queue = [];

function lifecycle(uuid, state) {
  if (uuid) frame({ type: "command_lifecycle", command_uuid: uuid, state });
}

function interrupt() {
  if (turn) turn.aborted = true;
  turn?.wake?.();
}

function textOf(content) {
  if (typeof content === "string") return content;
  return (content ?? []).filter((b) => b.type === "text").map((b) => b.text).join("\n");
}

function usage(out) {
  return { input_tokens: 12, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000, output_tokens: out, output_tokens_details: { thinking_tokens: 0 } };
}

/** Streams one assistant message made of blocks: [{kind:"thinking"|"text"|"tool", ...}]; returns when it is fully sent. */
async function say(blocks, stop = "end_turn") {
  const id = "msg_" + randomUUID().replaceAll("-", "").slice(0, 24);
  const event = (e) => frame({ type: "stream_event", event: e, parent_tool_use_id: null, api_message_id: id });
  const base = { model, id, type: "message", role: "assistant", stop_reason: null, stop_sequence: null, usage: usage(1) };
  event({ type: "message_start", message: { ...base, content: [] } });
  let i = 0;
  for (const b of blocks) {
    if (turn?.aborted) break;
    if (b.kind === "thinking") {
      event({ type: "content_block_start", index: i, content_block: { type: "thinking", thinking: "", signature: "" } });
      for (const part of chunks(b.text, 5)) {
        event({ type: "content_block_delta", index: i, delta: { type: "thinking_delta", thinking: part } });
        await sleep(40);
      }
      frame({ type: "assistant", message: { ...base, content: [{ type: "thinking", thinking: b.text, signature: "fake" }] }, parent_tool_use_id: null });
    } else if (b.kind === "text") {
      event({ type: "content_block_start", index: i, content_block: { type: "text", text: "" } });
      for (const part of chunks(b.text, b.parts ?? 6)) {
        if (turn?.aborted) break;
        event({ type: "content_block_delta", index: i, delta: { type: "text_delta", text: part } });
        await sleep(b.delay ?? 60);
      }
      frame({ type: "assistant", message: { ...base, content: [{ type: "text", text: b.text }] }, parent_tool_use_id: null });
    } else if (b.kind === "tool") {
      event({ type: "content_block_start", index: i, content_block: { type: "tool_use", id: b.id, name: b.name, input: {}, caller: { type: "direct" } } });
      for (const part of chunks(JSON.stringify(b.input), 3)) {
        event({ type: "content_block_delta", index: i, delta: { type: "input_json_delta", partial_json: part } });
        await sleep(20);
      }
      frame({ type: "assistant", message: { ...base, stop_reason: "tool_use", content: [{ type: "tool_use", id: b.id, name: b.name, input: b.input, caller: { type: "direct" } }] }, parent_tool_use_id: null });
    }
    event({ type: "content_block_stop", index: i++ });
  }
  event({ type: "message_delta", delta: { stop_reason: stop, stop_sequence: null, stop_details: null, container: null }, usage: usage(40) });
  event({ type: "message_stop" });
}

function chunks(text, n) {
  const size = Math.max(1, Math.ceil(text.length / n));
  const out = [];
  for (let i = 0; i < text.length; i += size) out.push(text.slice(i, i + size));
  return out.length ? out : [""];
}

const abs = (cwd, p) => (isAbsolute(p) ? p : resolve(cwd, p));
const shell = (command, cwd) =>
  new Promise((res) =>
    execFile(process.platform === "win32" ? "cmd.exe" : "/bin/sh", process.platform === "win32" ? ["/d", "/s", "/c", command] : ["-c", command], { cwd, timeout: 20000, windowsHide: true }, (err, stdout, stderr) =>
      res({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), code: err ? (typeof err.code === "number" ? err.code : 1) : 0 }),
    ),
  );

/** Runs one tool call (after approval). Returns the tool_result's text and error flag. */
async function runTool(name, input, cwd) {
  try {
    if (name === "Write") {
      const p = abs(cwd, input.file_path);
      mkdirSync(dirname(p), { recursive: true });
      writeFileSync(p, input.content);
      return { text: `File created successfully at: ${p}` };
    }
    if (name === "Edit") {
      const p = abs(cwd, input.file_path);
      const cur = readFileSync(p, "utf8");
      writeFileSync(p, cur.replace(input.old_string, input.new_string));
      return { text: `The file ${p} has been updated successfully.` };
    }
    if (name === "Read") {
      const p = abs(cwd, input.file_path);
      return { text: existsSync(p) ? readFileSync(p, "utf8").split("\n").slice(0, 40).map((l, i) => `${String(i + 1).padStart(6)}\t${l}`).join("\n") : `File does not exist: ${p}`, error: !existsSync(p) };
    }
    if (name === "Bash") {
      const r = await shell(input.command, cwd);
      return { text: (r.stdout + r.stderr).trim() || "(no output)", error: r.code !== 0 };
    }
  } catch (e) {
    return { text: String(e.message ?? e), error: true };
  }
  return { text: "ok" };
}

function needsApproval(name) {
  if (permissionMode === "bypassPermissions") return false;
  if (name === "Read") return false;
  if (permissionMode === "acceptEdits" && (name === "Write" || name === "Edit")) return false;
  return true;
}

/** One tool call: assistant frame with the tool_use, the approval round trip, the tool_result. Returns whether it ran. */
async function callTool(name, input, cwd, thought) {
  const id = "toolu_" + randomUUID().replaceAll("-", "").slice(0, 22);
  await say([...(thought ? [{ kind: "text", text: thought }] : []), { kind: "tool", id, name, input }], "tool_use");
  if (turn.aborted) return false;
  let allowed = true;
  let message = "";
  if (needsApproval(name)) {
    frame({ type: "system", subtype: "status", status: "requesting_permission" });
    const answer = await Promise.race([
      ask({
        subtype: "can_use_tool",
        tool_name: name,
        input,
        tool_use_id: id,
        permission_suggestions: [{ type: "addRules", rules: [{ toolName: name }], behavior: "allow", destination: "session" }],
        decision_reason: "This command requires approval",
        title: `Claude wants to use ${name}`,
        display_name: name,
      }),
      new Promise((r) => {
        turn.wake = () => r({ behavior: "deny", message: "interrupted" });
      }),
    ]);
    turn.wake = null;
    allowed = answer?.response?.behavior === "allow" || answer?.behavior === "allow";
    message = answer?.response?.message ?? answer?.message ?? "";
    if (answer?.response?.updatedInput) input = answer.response.updatedInput;
    if (turn.aborted) return false;
  }
  const result = allowed ? await runTool(name, input, cwd) : { text: message || "The user doesn't want to proceed with this tool use. The tool use was rejected.", error: true };
  frame({
    type: "user",
    message: { role: "user", content: [{ tool_use_id: id, type: "tool_result", content: result.text, ...(result.error ? { is_error: true } : {}) }] },
    parent_tool_use_id: null,
    timestamp: new Date().toISOString(),
    tool_use_result: result.text,
  });
  return allowed;
}

async function runTurn(first, cwd) {
  const text = textOf(first.message.content);
  const images = (Array.isArray(first.message.content) ? first.message.content : []).filter((b) => b.type === "image");
  const t0 = Date.now();
  turn = { aborted: false, steers: [], wake: null };
  lifecycle(first.uuid, "started");
  frame({
    type: "system",
    subtype: "init",
    cwd,
    tools: ["Bash", "Edit", "Read", "Write", "Agent"],
    mcp_servers: [],
    model,
    permissionMode,
    slash_commands: COMMANDS.map((c) => c.name),
    apiKeySource: "none",
    claude_code_version: VERSION,
    output_style: "default",
    agents: [],
    skills: [],
    plugins: [],
    capabilities: ["interrupt_receipt_v1", "msg_lifecycle_v1"],
    user_message_uuids: [first.uuid],
  });
  frame({ type: "system", subtype: "status", status: "requesting", user_message_uuids: [first.uuid] });
  await sleep(150);
  let final = "";
  try {
    if (/\[fail\]/i.test(text)) {
      frame({ type: "result", subtype: "error_during_execution", is_error: true, duration_ms: 50, num_turns: 1, errors: ["API Error: 529 overloaded_error (fake)"], stop_reason: null, total_cost_usd: 0, usage: usage(0), modelUsage: {}, permission_denials: [] });
      lifecycle(first.uuid, "completed");
      turn = null;
      return;
    }
    await say([{ kind: "thinking", text: "The user asks: " + text.slice(0, 80).replace(/\s+/g, " ") + ". I should look at the folder first, then answer briefly." }], "end_turn");
    if (images.length) {
      const im = images[0].source ?? {};
      final = `I can see ${images.length} image${images.length > 1 ? "s" : ""} (${im.media_type ?? "unknown type"}, ${Math.round(String(im.data ?? "").length * 0.75)} bytes).`;
      await say([{ kind: "text", text: final }]);
    } else if (/\[slow\]/i.test(text)) {
      await say([{ kind: "text", text: "Working on it, this takes a while. ", delay: 200 }], "tool_use");
      for (let n = 1; n <= 40 && !turn.aborted; n++) {
        await sleep(1500);
        if (turn.steers.length) break;
        await say([{ kind: "text", text: `Step ${n} of 40 done. `, parts: 2, delay: 100 }], "tool_use");
      }
      final = turn.aborted ? "" : "Finished the slow job.";
      if (!turn.aborted) await say([{ kind: "text", text: final }]);
    } else {
      await say([{ kind: "text", text: "Let me take a look at the folder first." }], "tool_use");
      await callTool("Read", { file_path: "README.md" }, cwd);
      if (/\[(write|edit)\]/i.test(text)) await callTool("Write", { file_path: "fake-notes.txt", content: "alpha\nsecond line\n" }, cwd, "I will write a notes file.");
      if (/\[edit\]/i.test(text)) {
        await callTool("Edit", { file_path: "fake-notes.txt", old_string: "alpha", new_string: "beta" }, cwd, "Now change alpha to beta.");
      }
      if (/\[(bash|edit)\]/i.test(text)) await callTool("Bash", { command: "echo from-fake-claude && ls", description: "List the folder" }, cwd, "And run a command.");
      final = `Done. You said: ${text.replace(/\s+/g, " ").slice(0, 120)}`;
      if (!turn.aborted) await say([{ kind: "text", text: final }]);
    }
    // steers read during the turn are folded into the end of the answer
    for (const s of turn.steers) {
      if (turn.aborted) break;
      await say([{ kind: "text", text: `Noted your follow-up: ${s.text.slice(0, 80)}` }]);
      final += ` Noted your follow-up: ${s.text}`;
    }
  } finally {
    const aborted = turn.aborted;
    const steers = turn.steers;
    turn = null;
    for (const hid of stopHookIds) {
      await Promise.race([ask({ subtype: "hook_callback", callback_id: hid, input: { hook_event_name: "Stop", session_id: sessionId, cwd, stop_hook_active: false, last_assistant_message: final, permission_mode: permissionMode }, tool_use_id: null }), sleep(1500)]);
    }
    frame(
      aborted
        ? { type: "result", subtype: "error_during_execution", is_error: true, duration_ms: Date.now() - t0, num_turns: 1, errors: ["[Request interrupted by user]"], stop_reason: null, terminal_reason: "aborted_streaming", total_cost_usd: 0, usage: usage(5), modelUsage: {}, permission_denials: [] }
        : { type: "result", subtype: "success", is_error: false, duration_ms: Date.now() - t0, duration_api_ms: Date.now() - t0, num_turns: 1, result: final, stop_reason: "end_turn", terminal_reason: "completed", total_cost_usd: 0.0021, usage: usage(120), modelUsage: { [model]: { inputTokens: 12, outputTokens: 120, cacheReadInputTokens: 2000, cacheCreationInputTokens: 0, webSearchRequests: 0, costUSD: 0.0021, contextWindow: 200000, maxOutputTokens: 64000 } }, permission_denials: [] },
    );
    lifecycle(first.uuid, "completed");
    for (const s of steers) lifecycle(s.uuid, "completed");
  }
}

let cwd = process.cwd();
let draining = false;
async function drain() {
  if (draining) return;
  draining = true;
  while (queue.length) await runTurn(queue.shift(), cwd);
  draining = false;
}

function onUser(msg) {
  msg.uuid ??= randomUUID();
  lifecycle(msg.uuid, "queued");
  if (turn && msg.priority) {
    // a steer: read at once, and folded into the running answer
    lifecycle(msg.uuid, "started");
    turn.steers.push({ text: textOf(msg.message.content), uuid: msg.uuid });
    return;
  }
  queue.push(msg);
  void drain();
}

createInterface({ input: process.stdin }).on("line", (line) => {
  if (!line.trim()) return;
  let msg;
  try {
    msg = JSON.parse(line);
  } catch {
    return;
  }
  log(msg);
  if (msg.type === "control_request") return handleControl(msg);
  if (msg.type === "control_response") {
    const r = waiting.get(msg.response?.request_id);
    waiting.delete(msg.response?.request_id);
    return r?.(msg.response?.response ?? msg.response);
  }
  if (msg.type === "user") return onUser(msg);
});
process.stdin.on("end", () => setTimeout(() => process.exit(0), 200));
