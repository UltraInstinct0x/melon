/**
 * ACP `session/update` (as `agy acp` sends it) → Melon's ProviderEvents. Field names agy uses for commands follow
 * T3 Code's AntigravityProtocol (MIT, Copyright (c) 2026 T3 Tools Inc.). One mapper per runtime.
 */
import type { ContextUsage, ItemPayload, ItemStatus, ItemType, ProviderEvent, RequestPayload, TodoStep } from "@melon/types";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" && !Array.isArray(v) ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const first = (o: Obj, ...keys: string[]) => keys.map((k) => str(o[k])).find(Boolean) ?? "";
const LIMIT = 8000;
const tail = (s: string) => (s.length > LIMIT ? `[Earlier output truncated]\n\n${s.slice(-LIMIT)}` : s);

export interface AcpToolCall {
  toolCallId: string;
  title?: string;
  kind?: string;
  status?: string;
  content?: unknown[];
  locations?: unknown[];
  rawInput?: unknown;
  rawOutput?: unknown;
}

export const antigravityCommand = (call: AcpToolCall): string => first(obj(call.rawInput), "CommandLine", "command", "command_line", "commandLine");

/** The line-level change between two file texts, with their common start and end left out. */
export function lineDiff(oldText: string, newText: string): { add: number; del: number; diff: string } {
  const split = (s: string) => (s ? s.replace(/\n$/, "").split("\n") : []);
  const a = split(oldText);
  const b = split(newText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end++;
  const removed = a.slice(start, a.length - end);
  const added = b.slice(start, b.length - end);
  const diff = [`@@ -${start + 1},${removed.length} +${start + 1},${added.length} @@`, ...removed.map((l) => `-${l}`), ...added.map((l) => `+${l}`)].join("\n");
  return { add: added.length, del: removed.length, diff };
}

const contentText = (content: unknown[] | undefined): string =>
  arr(content)
    .map(obj)
    .filter((c) => c.type === "content")
    .map((c) => str(obj(c.content).text))
    .filter(Boolean)
    .join("\n");

/** The MCP server and tool a call goes to, when it is one. */
export function antigravityMcpCall(call: AcpToolCall): { server: string; tool: string } | null {
  const input = obj(call.rawInput);
  if (str(input.ServerName) && str(input.ToolName)) return { server: str(input.ServerName), tool: str(input.ToolName) };
  const m = /^Run(?:ning)? mcp_([A-Za-z0-9-]+)_([A-Za-z0-9_]+)\??$/.exec((call.title ?? "").trim());
  return m ? { server: m[1]!, tool: m[2]! } : null;
}

export function antigravityToolItem(call: AcpToolCall): { type: ItemType; payload: ItemPayload; status: ItemStatus } {
  const input = obj(call.rawInput);
  const output = obj(call.rawOutput);
  const command = antigravityCommand(call);
  const diffs = arr(call.content)
    .map(obj)
    .filter((c) => c.type === "diff");
  const path = str(obj(arr(call.locations)[0]).path) || str(diffs[0]?.path) || first(input, "path", "file_path", "AbsolutePath", "TargetFile");
  const exitCode = num(output.exitCode) ?? num(output.exit_code) ?? num(input.exitCode) ?? num(input.exit_code);
  let status: ItemStatus = call.status === "completed" ? "completed" : call.status === "failed" ? "failed" : "running";
  if (status === "completed" && exitCode !== undefined && exitCode !== 0) status = "failed";
  const text = tail(first(output, "combinedOutput", "combined_output") || contentText(call.content) || str(call.rawOutput));
  const done = (type: ItemType, payload: ItemPayload) => ({ type, payload: { ...payload, ...(status === "failed" ? { isError: true } : {}) }, status });
  const out = text ? { output: text } : {};
  const mcp = antigravityMcpCall(call);

  if (mcp) return done("mcp_tool", { tool: `mcp__${mcp.server}__${mcp.tool}`, server: mcp.server, input: input.Arguments ?? input, ...out });
  if (command) {
    const cwd = first(input, "Cwd", "cwd", "WorkingDirectory", "working_dir", "workingDir");
    return done("command_execution", { tool: "Bash", command, input: { command, ...(cwd ? { cwd } : {}) }, ...(cwd ? { cwd } : {}), ...(exitCode !== undefined ? { exitCode } : {}), ...out });
  }
  if (diffs.length || call.kind === "edit" || call.kind === "delete" || call.kind === "move") {
    const changes = diffs.length
      ? diffs.map((d) => {
          const { add, del, diff } = lineDiff(str(d.oldText), str(d.newText));
          const kind = d.oldText === null || d.oldText === undefined ? ("create" as const) : ("modify" as const);
          return { path: str(d.path), kind, add, del, diff };
        })
      : path
        ? [{ path, kind: call.kind === "delete" ? ("delete" as const) : call.kind === "move" ? ("rename" as const) : ("modify" as const) }]
        : [];
    return done("file_change", {
      tool: call.kind === "delete" ? "Delete" : changes.every((c) => c.kind === "create") && changes.length ? "Write" : "Edit",
      input,
      ...(path ? { path } : {}),
      ...(changes.length ? { changes } : {}),
      ...(status === "failed" ? out : {}),
    });
  }
  const title = call.title?.trim();
  const named = { input, ...(title ? { title } : {}), ...out };
  if (call.kind === "read") return done("file_read", { tool: "Read", path, ...named });
  if (call.kind === "search") return done("file_search", { tool: "Search", query: first(input, "query", "Query", "pattern", "Pattern") || title || "", ...named });
  if (call.kind === "fetch") return done("web_fetch", { tool: "WebFetch", url: first(input, "url", "Url"), ...named });
  return done("dynamic_tool", { tool: title || "Tool", ...named });
}

/** The approval card for a permission request. */
export function antigravityApproval(call: AcpToolCall): RequestPayload {
  const item = antigravityToolItem(call);
  const p = item.payload;
  const change = p.changes?.[0];
  const args =
    item.type === "command_execution" ? p.input : change ? { file_path: change.path, ...(change.diff ? { diff: change.diff } : {}) } : (call.rawInput ?? {});
  return { tool: p.tool ?? "Tool", args, ...(call.title ? { reason: call.title } : {}) };
}

export class AntigravityMapper {
  private seq = 0;
  private text: { key: string; type: "assistant_message" | "reasoning" } | undefined;
  private tools = new Map<string, AcpToolCall>();
  private plan: string | undefined;
  context: ContextUsage | undefined;

  constructor(private nonce: string) {}

  private closeText(): ProviderEvent[] {
    const open = this.text;
    this.text = undefined;
    return open ? [{ t: "item.update", key: open.key, status: "completed", streaming: false }] : [];
  }

  private chunk(type: "assistant_message" | "reasoning", delta: string): ProviderEvent[] {
    if (!delta) return [];
    const out: ProviderEvent[] = [];
    if (this.text?.type !== type) {
      out.push(...this.closeText());
      this.text = { key: `${this.nonce}-${type}-${++this.seq}`, type };
      out.push({ t: "item.open", key: this.text.key, type, payload: { text: "" }, status: "running", streaming: true });
    }
    out.push({ t: "item.append", key: this.text.key, kind: type === "reasoning" ? "reasoning" : "text", text: delta });
    return out;
  }

  /** What is known of a tool call so far (a permission request may only name its id). */
  toolCall(patch: AcpToolCall): AcpToolCall {
    return { ...this.tools.get(patch.toolCallId), ...definedOnly(patch) } as AcpToolCall;
  }

  update(update: Obj): ProviderEvent[] {
    switch (str(update.sessionUpdate)) {
      case "agent_message_chunk":
        return this.chunk("assistant_message", str(obj(update.content).text));
      case "agent_thought_chunk":
        return this.chunk("reasoning", str(obj(update.content).text));
      case "tool_call":
      case "tool_call_update": {
        const id = str(update.toolCallId);
        // Questions travel as `interaction_…` calls and are shown as their own card.
        if (!id || id.startsWith("interaction_")) return [];
        const known = this.tools.has(id);
        const call = this.toolCall(update as unknown as AcpToolCall);
        this.tools.set(id, call);
        const item = antigravityToolItem(call);
        const key = `${this.nonce}-${id}`;
        if (item.status !== "running") this.tools.delete(id);
        const out = this.closeText();
        out.push(
          known
            ? { t: "item.update", key, status: item.status, payload: item.payload }
            : { t: "item.open", key, type: item.type, nativeId: id, payload: item.payload, status: item.status, streaming: false },
        );
        return out;
      }
      case "plan": {
        const steps = arr(update.entries)
          .map(obj)
          .filter((e) => str(e.content))
          .map((e): TodoStep => ({ text: str(e.content), status: e.status === "completed" ? "completed" : e.status === "in_progress" ? "in_progress" : "pending" }));
        const key = (this.plan ??= `${this.nonce}-plan-${++this.seq}`);
        return [{ t: "item.open", key, type: "todo_list", payload: { steps }, status: "completed", streaming: false }];
      }
      case "available_commands_update":
        return [
          {
            t: "meta",
            slashCommands: arr(update.availableCommands)
              .map(obj)
              .map((c) => ({ name: str(c.name), ...(str(c.description) ? { description: str(c.description) } : {}) }))
              .filter((c) => c.name),
          },
        ];
      case "usage_update": {
        const used = num(update.used);
        if (used !== undefined) this.context = { tokens: used, ...(num(update.size) ? { window: num(update.size) } : {}) };
        return [];
      }
      default:
        return [];
    }
  }

  end(status: "completed" | "interrupted" | "failed"): ProviderEvent[] {
    const events = this.closeText();
    for (const id of this.tools.keys())
      events.push({ t: "item.update", key: `${this.nonce}-${id}`, status: status === "completed" ? "completed" : "interrupted", streaming: false });
    this.tools.clear();
    this.plan = undefined;
    return events;
  }
}

const definedOnly = (o: object): object => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null && v !== undefined));
