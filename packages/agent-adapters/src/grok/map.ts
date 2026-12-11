/**
 * Cursor SDK interaction updates → Melon's ProviderEvents. The tool projection follows T3 Code's Cursor adapter
 * (MIT, Copyright (c) 2026 T3 Tools Inc.). One mapper per runtime; `end()` closes what a turn left open.
 */
import type { InteractionUpdate } from "@cursor/sdk";
import type { ItemPayload, ItemStatus, ItemType, ProviderEvent, ProviderUsage, TodoStep } from "@melon/types";
import { diffCounts } from "../codex/map.js";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

/** A tool call as the SDK reports it (typed loosely: the SDK adds tool kinds between releases). */
export interface GrokToolCall {
  type: string;
  args?: Obj;
  result?: { status: "success" | "error"; value?: Obj; error?: unknown };
}

const lineCount = (s: string) => (s ? s.replace(/\n$/, "").split("\n").length : 0);

function errorText(error: unknown): string {
  if (typeof error === "string") return error;
  const e = obj(error);
  return str(e.message) || str(e.error) || (error === undefined ? "" : JSON.stringify(error));
}

function searchOutput(call: GrokToolCall): string {
  const v = obj(call.result?.value);
  switch (call.type) {
    case "glob":
      return arr(v.files).join("\n");
    case "grep":
      return Object.values(obj(v.workspaceResults))
        .flatMap((r) => {
          const { type, output } = r as { type: string; output: Obj };
          if (type === "files") return arr(output.files).map(String);
          if (type === "count") return arr(output.counts).map((c) => `${str(obj(c).file)}: ${obj(c).count}`);
          return arr(output.matches).map((m) => `${str(obj(m).file)}:${obj(m).lineNumber ?? ""}: ${str(obj(m).line)}`);
        })
        .join("\n");
    case "semSearch":
      return str(v.results);
    case "readLints":
      return arr(v.fileDiagnostics)
        .flatMap((f) => arr(obj(f).diagnostics).map((d) => `${str(obj(f).path)}: ${str(obj(d).message)}`))
        .join("\n");
    default:
      return v.directoryTreeRoot ? lsOutput(obj(v.directoryTreeRoot)).join("\n") : "";
  }
}

function lsOutput(node: Obj): string[] {
  const dir = str(node.absPath);
  return [...arr(node.childrenFiles).map((f) => `${dir}/${str(obj(f).name)}`), ...arr(node.childrenDirs).flatMap((d) => lsOutput(obj(d)))];
}

const TODO_STATUS: Record<string, TodoStep["status"]> = { inProgress: "in_progress", completed: "completed" };

/** The Melon item for a tool call, as far as it is known. */
export function grokToolItem(call: GrokToolCall, streamed = ""): { type: ItemType; payload: ItemPayload; status: ItemStatus } {
  const args = obj(call.args);
  const result = call.result;
  const value = obj(result?.value);
  const failed = result?.status === "error";
  const error = failed ? errorText(result!.error) : "";
  let status: ItemStatus = !result ? "running" : failed ? "failed" : "completed";
  const done = (type: ItemType, payload: ItemPayload) => ({
    type,
    payload: { ...payload, ...(status === "failed" ? { isError: true } : {}) },
    status,
  });
  const path = str(args.path);

  switch (call.type) {
    case "shell": {
      const command = str(args.command);
      const cwd = str(args.workingDirectory);
      const exitCode = num(value.exitCode);
      if (exitCode !== undefined && exitCode !== 0) status = "failed";
      const output = [str(value.stdout), str(value.stderr)].filter(Boolean).join("\n") || error || streamed;
      return done("command_execution", {
        tool: "Bash",
        command,
        input: { command, ...(cwd ? { cwd } : {}) },
        ...(cwd ? { cwd } : {}),
        ...(output ? { output } : {}),
        ...(exitCode !== undefined ? { exitCode } : {}),
        ...(num(value.executionTime) !== undefined ? { durationMs: num(value.executionTime) } : {}),
      });
    }
    case "write":
    case "edit":
    case "delete":
    case "generateImage": {
      const file = path || str(args.filePath);
      const diff = str(value.diffString);
      const written = call.type === "write" ? str(args.fileText) : "";
      const counts = diff ? diffCounts(diff) : { add: 0, del: 0 };
      const add = num(value.linesAdded) ?? num(value.linesCreated) ?? (written ? lineCount(written) : counts.add);
      const del = num(value.linesRemoved) ?? counts.del;
      return done("file_change", {
        tool: call.type === "delete" ? "Delete" : call.type === "edit" ? "Edit" : "Write",
        input: args,
        path: file,
        changes: [{ path: file, kind: call.type === "delete" ? "delete" : call.type === "edit" ? "modify" : "create", add, del, ...(diff ? { diff } : {}) }],
        ...(error ? { output: error } : {}),
      });
    }
    case "read":
      return done("file_read", { tool: "Read", input: args, path, ...(result ? { output: error || str(value.content) } : {}) });
    case "glob":
    case "grep":
    case "ls":
    case "readLints":
    case "semSearch": {
      const query = str(args.globPattern) || str(args.pattern) || str(args.query) || path || arr(args.paths).join(", ");
      const tool = { glob: "Glob", grep: "Grep", ls: "LS", readLints: "Diagnostics", semSearch: "Search" }[call.type];
      return done("file_search", { tool, input: args, query, ...(result ? { output: error || searchOutput(call) } : {}) });
    }
    case "mcp": {
      const server = str(args.providerIdentifier) || "mcp";
      const output = arr(value.content)
        .map((c) => str(obj(obj(c).text).text))
        .filter(Boolean)
        .join("\n");
      if (value.isError === true) status = "failed";
      return done("mcp_tool", { tool: `mcp__${server}__${str(args.toolName) || "unknown"}`, server, input: args.args ?? {}, ...(result ? { output: error || output } : {}) });
    }
    case "createPlan":
      return done("proposed_plan", { text: str(args.plan) });
    case "updateTodos": {
      const steps = arr(value.todos ?? args.todos)
        .map(obj)
        .filter((t) => t.status !== "cancelled" && str(t.content).trim())
        .map((t): TodoStep => ({ text: str(t.content), status: TODO_STATUS[str(t.status)] ?? "pending" }));
      return done("todo_list", { steps });
    }
    case "task": {
      const kind = str(obj(args.subagentType).kind) || str(args.subagentType);
      return done("subagent", {
        tool: "Task",
        description: str(args.description),
        input: args,
        ...(kind ? { subagentType: kind } : {}),
        ...(error ? { output: error } : {}),
        ...(num(value.durationMs) !== undefined ? { durationMs: num(value.durationMs) } : {}),
      });
    }
    default:
      return done("dynamic_tool", { tool: call.type, input: args, ...(result ? { output: error || JSON.stringify(result.value ?? {}) } : {}) });
  }
}

export class GrokMapper {
  private seq = 0;
  private text: { key: string; type: "assistant_message" | "reasoning" } | undefined;
  private tools = new Map<string, { call: GrokToolCall; streamed: string; type: ItemType }>();
  private lastShell: string | undefined;
  private usage: Required<Pick<ProviderUsage, "inputTokens" | "outputTokens" | "cachedInputTokens" | "reasoningTokens">> | undefined;

  /** @param nonce keeps keys unique across the runtimes of one thread. */
  constructor(private nonce: string) {}

  private closeText(): ProviderEvent[] {
    const open = this.text;
    this.text = undefined;
    return open ? [{ t: "item.update", key: open.key, status: "completed", streaming: false }] : [];
  }

  private appendText(type: "assistant_message" | "reasoning", delta: string): ProviderEvent[] {
    const out: ProviderEvent[] = [];
    if (this.text?.type !== type) {
      out.push(...this.closeText());
      this.text = { key: `${this.nonce}-${type}-${++this.seq}`, type };
      out.push({ t: "item.open", key: this.text.key, type, payload: { text: "" }, status: "running", streaming: true });
    }
    out.push({ t: "item.append", key: this.text.key, kind: type === "reasoning" ? "reasoning" : "text", text: delta });
    return out;
  }

  private tool(callId: string, call: GrokToolCall): ProviderEvent[] {
    const key = `${this.nonce}-${callId}`;
    const open = this.tools.get(key);
    const item = grokToolItem(call, open?.streamed);
    if (call.type === "shell") this.lastShell = key;
    if (!open) {
      this.tools.set(key, { call, streamed: "", type: item.type });
      const out: ProviderEvent[] = [{ t: "item.open", key, type: item.type, nativeId: callId, payload: item.payload, status: item.status, streaming: false }];
      if (item.status !== "running") this.tools.delete(key);
      return out;
    }
    open.call = call;
    if (item.status !== "running") this.tools.delete(key);
    return [{ t: "item.update", key, status: item.status, payload: item.payload }];
  }

  update(update: InteractionUpdate): ProviderEvent[] {
    const u = update as unknown as Obj & { type: string };
    switch (u.type) {
      case "text-delta":
        return this.appendText("assistant_message", str(u.text));
      case "thinking-delta":
        return this.appendText("reasoning", str(u.text));
      case "thinking-completed":
      case "step-completed":
        return this.closeText();
      case "tool-call-started":
      case "partial-tool-call":
      case "tool-call-completed":
        return [...this.closeText(), ...this.tool(str(u.callId), u.toolCall as GrokToolCall)];
      case "shell-output-delta":
      case "shell-tool-call-delta": {
        const event = obj(u.event);
        const key = u.type === "shell-tool-call-delta" ? `${this.nonce}-${str(u.callId)}` : this.lastShell;
        const chunk =
          u.type === "shell-tool-call-delta" ? str(u.content) : event.case === "stdout" || event.case === "stderr" ? str(obj(event.value).data) : "";
        const open = key ? this.tools.get(key) : undefined;
        if (!key || !open || !chunk) return [];
        open.streamed += chunk;
        return [{ t: "command.output", key, chunk }];
      }
      case "turn-ended": {
        const t = obj(u.usage);
        if (num(t.inputTokens) !== undefined) {
          const sum = (this.usage ??= { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0 });
          sum.inputTokens += num(t.inputTokens)!;
          sum.outputTokens += num(t.outputTokens) ?? 0;
          sum.cachedInputTokens += num(t.cacheReadTokens) ?? 0;
          sum.reasoningTokens += num(t.reasoningTokens) ?? 0;
        }
        return this.closeText();
      }
      case "summary-completed":
        return u.failed === true
          ? []
          : [{ t: "item.open", key: `${this.nonce}-compact-${++this.seq}`, type: "compaction", payload: { text: "Conversation compacted." }, status: "completed", streaming: false }];
      default:
        return [];
    }
  }

  /** Closes the turn's open items and returns its usage. */
  end(status: "completed" | "interrupted" | "failed"): { events: ProviderEvent[]; usage?: ProviderUsage } {
    const events = this.closeText();
    for (const [key] of this.tools) events.push({ t: "item.update", key, status: status === "completed" ? "completed" : "interrupted", streaming: false });
    this.tools.clear();
    this.lastShell = undefined;
    const usage = this.usage ? { ...this.usage, scope: "turn" as const } : undefined;
    this.usage = undefined;
    return { events, ...(usage ? { usage } : {}) };
  }
}
