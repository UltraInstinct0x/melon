/**
 * The Antigravity ProviderRuntime: Google's own `agy acp`, unmodified, driven over the Agent Client Protocol. It
 * implements the Core's `ProviderRuntime` shape (core/src/agents/runtimes.ts) structurally. The session setup and
 * permission rules follow T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.): sessions stay in agy's `default` mode (its
 * CLI rejects the broader ones) and Melon answers permission requests from the thread's current permission mode.
 */
import { randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import { pathToFileURL } from "node:url";
import type { AgentQuestion, ContextUsage, PermissionDecision, ProviderEvent, TurnAttachment } from "@melon/types";
import { AcpConnection, AcpError, type AcpSpawn } from "../acp/client.js";
import { failureMessage } from "../failure.js";
import { AsyncQueue, attachedImagePaths, imageMime } from "../util.js";
import { antigravityApproval, antigravityMcpCall, AntigravityMapper, type AcpToolCall } from "./map.js";
import { ANTIGRAVITY_AUTH_METHOD, ANTIGRAVITY_AUTH_PREFIX, antigravityArgs, antigravityEnv, prepareAntigravityProfile } from "./profile.js";
import { versionAtLeast } from "./install.js";

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === "object" ? (v as Obj) : {});
const str = (v: unknown): string => (typeof v === "string" ? v : "");
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);

export const ANTIGRAVITY_SIGN_IN_REQUIRED = "Antigravity is not signed in.";
export const ANTIGRAVITY_PREFIX = "antigravity:";

export interface AntigravityRuntimeOptions {
  mode: "start" | "resume";
  resumeId?: string;
  cwd: string;
  model?: string;
  effort?: string;
  permissionMode?: string;
  env?: Record<string, string>;
  geminiHome: string;
  /** The `agy` executable, or (tests) a full replacement for the process to run. */
  binary: string;
  spawnOverride?: AcpSpawn;
  mcpServers?: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
  bootTimeoutMs?: number;
}

export interface AntigravityDispatchTurn {
  turnId: string;
  text: string;
  attachments?: TurnAttachment[];
  promptUuid: string;
  compact?: boolean;
}

export interface AntigravityModel {
  value: string;
  name: string;
  description?: string;
}

const selectOptions = (option: Obj): AntigravityModel[] =>
  arr(option.options)
    .flatMap((e) => (Array.isArray(obj(e).options) ? arr(obj(e).options) : [e]))
    .map(obj)
    .filter((e) => str(e.value))
    .map((e) => ({ value: str(e.value), name: str(e.name) || str(e.value), ...(str(e.description) ? { description: str(e.description) } : {}) }));

/** The account's models and thinking levels, from a new session's config options. */
export function antigravityCatalog(session: Obj): { models: AntigravityModel[]; current?: string; efforts: string[]; effort?: string } {
  const options = arr(session.configOptions).map(obj);
  const model = options.find((o) => o.id === "model");
  const thought = options.find((o) => o.category === "thought_level");
  const legacy = obj(session.models);
  const models = model
    ? selectOptions(model)
    : arr(legacy.availableModels)
        .map(obj)
        .map((m) => ({ value: str(m.modelId), name: str(m.name) || str(m.modelId) }))
        .filter((m) => m.value);
  const current = str(model?.currentValue) || str(legacy.currentModelId);
  return {
    models,
    ...(current ? { current } : {}),
    efforts: thought ? selectOptions(thought).map((o) => o.value) : [],
    ...(str(thought?.currentValue) ? { effort: str(thought!.currentValue) } : {}),
  };
}

/** A started and signed-in `agy acp` process. Rejects with ANTIGRAVITY_SIGN_IN_REQUIRED when it wants a sign-in. */
export async function connectAntigravity(
  o: Pick<AntigravityRuntimeOptions, "binary" | "geminiHome" | "cwd" | "env" | "spawnOverride" | "bootTimeoutMs">,
  attach: (c: AcpConnection) => void = () => {},
): Promise<{ connection: AcpConnection; initialize: Obj }> {
  prepareAntigravityProfile(o.geminiHome);
  const env = antigravityEnv(o.geminiHome, { ...process.env, ...o.env });
  const connection = new AcpConnection(
    o.spawnOverride ? { ...o.spawnOverride, cwd: o.cwd, env: { ...env, ...o.spawnOverride.env } } : { command: o.binary, args: antigravityArgs(o.geminiHome), cwd: o.cwd, env },
  );
  attach(connection);
  const timeout = o.bootTimeoutMs ?? 60_000;
  let needsSignIn!: (e: Error) => void;
  const signIn = new Promise<never>((_, reject) => (needsSignIn = reject));
  signIn.catch(() => {});
  const watch = (line: string) => {
    if (line.includes(ANTIGRAVITY_AUTH_PREFIX)) needsSignIn(new Error(ANTIGRAVITY_SIGN_IN_REQUIRED));
  };
  connection.onText = watch;
  const poll = setInterval(() => watch(connection.stderrTail), 200);
  try {
    const initialize = await connection.request<Obj>(
      "initialize",
      { protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: "melon", title: "Melon", version: "1" } },
      timeout,
    );
    await Promise.race([connection.request("authenticate", { methodId: ANTIGRAVITY_AUTH_METHOD }, timeout), signIn]);
    return { connection, initialize };
  } catch (e) {
    connection.kill();
    throw e;
  } finally {
    clearInterval(poll);
  }
}

const WHERE = process.platform === "darwin" ? "on this Mac" : "on this server";
const MAX_INLINE = 10 * 1024 * 1024;

export class AntigravityRuntime {
  readonly provider = "antigravity";
  readonly events = new AsyncQueue<ProviderEvent>();
  private connection!: AcpConnection;
  private mapper = new AntigravityMapper(randomUUID().slice(0, 6));
  private sessionId: string | undefined;
  private session: Obj = {};
  private promptCapabilities: Obj = {};
  private steers = false;
  private requests = new Map<string, (decision?: PermissionDecision) => void>();
  /** Prompts sent and not yet answered: the turn ends with the last one (a steer is a further prompt). */
  private pending = 0;
  private turn: { id: string; interrupted: boolean; error?: string } | undefined;
  /** `session/load` replays history Melon already has. */
  private replaying = false;
  private closing = false;
  private closed = false;
  private resolveExit!: () => void;
  private readonly exitedP = new Promise<void>((r) => (this.resolveExit = r));

  private constructor(private o: AntigravityRuntimeOptions) {}

  static async open(o: AntigravityRuntimeOptions): Promise<AntigravityRuntime> {
    const rt = new AntigravityRuntime(o);
    try {
      await rt.boot();
    } catch (e) {
      rt.closing = true;
      rt.connection?.kill();
      const msg = (e as Error)?.message ?? String(e);
      const f = failureMessage(msg, "Antigravity", WHERE);
      throw Object.assign(new Error(f.failure ? f.text : `Antigravity couldn't start: ${msg}`), f.failure ? { failure: f.failure } : {});
    }
    return rt;
  }

  get nativeId(): string | undefined {
    return this.sessionId;
  }

  pid(): number | undefined {
    return this.connection?.pid;
  }

  private push(...evs: ProviderEvent[]): void {
    for (const e of evs) this.events.push(e);
  }

  private async boot(): Promise<void> {
    const o = this.o;
    const timeout = o.bootTimeoutMs ?? 60_000;
    const { connection, initialize } = await connectAntigravity(o, (c) => (this.connection = c));
    connection.onText = () => {};
    connection.onNotification = (method, params) => {
      if (method !== "session/update" || this.replaying || params.sessionId !== this.sessionId) return;
      this.push(...this.mapper.update(obj(params.update)));
    };
    connection.onRequest = (method, params, id) => this.onRequest(method, params, id);
    connection.onClose = (code) => this.onExit(code);
    const capabilities = obj(initialize.agentCapabilities);
    this.promptCapabilities = obj(capabilities.promptCapabilities);
    const version = str(obj(initialize.agentInfo).version);
    this.steers = Boolean(version) && versionAtLeast(version, "1.5.0");
    const base = {
      cwd: o.cwd,
      mcpServers: Object.entries(o.mcpServers ?? {}).map(([name, s]) => ({
        name,
        command: s.command,
        args: s.args,
        env: Object.entries(s.env ?? {}).map(([n, value]) => ({ name: n, value })),
      })),
    };
    if (o.mode === "resume" && o.resumeId) {
      this.sessionId = o.resumeId;
      const method = obj(capabilities.sessionCapabilities).resume ? "session/resume" : "session/load";
      this.replaying = method === "session/load";
      this.session = obj(await connection.request(method, { ...base, sessionId: o.resumeId }, timeout));
      this.replaying = false;
    } else {
      this.session = await connection.request("session/new", base, timeout);
      this.sessionId = str(this.session.sessionId) || undefined;
    }
    if (!this.sessionId) throw new Error("Antigravity did not return a session id.");
    this.push({ t: "native", nativeId: this.sessionId });
    await this.applySelection();
  }

  private async setOption(configId: string, value: string): Promise<void> {
    const res = obj(await this.connection.request("session/set_config_option", { sessionId: this.sessionId, configId, value }, 30_000));
    if (res.configOptions) this.session = { ...this.session, configOptions: res.configOptions };
  }

  /** The picked model and thinking level. A cold resume reports its default: never keep that over a saved choice. */
  private async applySelection(): Promise<void> {
    const model = this.o.model?.replace(ANTIGRAVITY_PREFIX, "");
    const catalog = antigravityCatalog(this.session);
    if (model && model !== "default" && model !== catalog.current) {
      if (catalog.models.length && !catalog.models.some((m) => m.value === model))
        throw new Error(`The Antigravity model "${model}" isn't available for this Google account. Pick another model.`);
      if (arr(this.session.configOptions).some((c) => obj(c).id === "model")) await this.setOption("model", model);
      else await this.connection.request("session/set_model", { sessionId: this.sessionId, modelId: model }, 30_000);
    }
    const after = antigravityCatalog(this.session);
    const thought = arr(this.session.configOptions).map(obj).find((c) => c.category === "thought_level");
    if (this.o.effort && thought && after.efforts.includes(this.o.effort) && this.o.effort !== after.effort) await this.setOption(str(thought.id), this.o.effort);
    const modes = obj(this.session.modes);
    const wanted = this.o.permissionMode === "auto" && arr(modes.availableModes).some((m) => obj(m).id === "auto") ? "auto" : "default";
    if (str(modes.currentModeId) && str(modes.currentModeId) !== wanted) {
      await this.connection.request("session/set_mode", { sessionId: this.sessionId, modeId: wanted }, 30_000);
      this.session = { ...this.session, modes: { ...modes, currentModeId: wanted } };
    }
  }

  private async prompt(turn: { text: string; attachments?: TurnAttachment[] }): Promise<Obj[]> {
    const blocks: Obj[] = [];
    let text = turn.text;
    const images = new Set<string>(attachedImagePaths(turn.text, this.o.cwd));
    const documents: string[] = [];
    for (const a of turn.attachments ?? []) {
      if (a.kind === "image" && a.path) images.add(a.path);
      else if (a.kind === "text" && a.text) text += `\n\n${a.name ? `${a.name}:\n` : ""}${a.text}`;
      else if (a.path) documents.push(a.path);
    }
    for (const path of images) {
      const data = this.promptCapabilities.image ? await readFile(path).then((b) => (b.length <= MAX_INLINE ? b.toString("base64") : null), () => null) : null;
      if (data) blocks.push({ type: "image", data, mimeType: imageMime(path) ?? "image/png" });
      else text += `\n[Attached file: ${path}]`;
    }
    for (const path of documents) {
      const info = await stat(path).catch(() => null);
      if (info && path.toLowerCase().endsWith(".pdf")) blocks.push({ type: "resource_link", uri: pathToFileURL(path).href, name: basename(path), mimeType: "application/pdf", size: info.size });
      else text += `\n[Attached file: ${path}]`;
    }
    return [{ type: "text", text }, ...blocks];
  }

  /** One prompt of the current turn. */
  private send(blocks: Obj[]): void {
    const turn = this.turn!;
    this.pending++;
    this.connection.request<Obj>("session/prompt", { sessionId: this.sessionId, prompt: blocks }).then(
      (res) => this.answered(turn, str(res.stopReason)),
      (e: AcpError) => {
        turn.error ??= e.message;
        this.answered(turn, "error");
      },
    );
  }

  private answered(turn: NonNullable<AntigravityRuntime["turn"]>, stopReason: string): void {
    if (this.turn !== turn || this.closed) return;
    if (--this.pending > 0) return;
    if (turn.interrupted || stopReason === "cancelled") this.settle("interrupted");
    else if (turn.error) this.settle("failed", turn.error);
    else if (stopReason === "refusal") this.settle("failed", "Antigravity refused to answer this message.");
    else this.settle("completed");
  }

  dispatch(turn: AntigravityDispatchTurn): void {
    if (this.closed || this.closing || !this.sessionId) throw new Error("Antigravity isn't running for this session any more. Send the message again.");
    if (this.turn) throw new Error("Antigravity is still working on the previous message.");
    const current = { id: turn.turnId, interrupted: false };
    this.turn = current;
    this.pending = 0;
    this.push({ t: "turn.started", providerTurnId: turn.turnId, promptUuid: turn.promptUuid });
    void (async () => {
      await this.applySelection();
      const blocks = await this.prompt(turn.compact ? { text: "/compact" } : turn);
      if (this.turn !== current) return;
      if (current.interrupted) return this.settle("interrupted");
      this.send(blocks);
    })().catch((e: unknown) => {
      if (this.turn === current && !this.closed) this.settle("failed", String((e as Error)?.message ?? e));
    });
  }

  private settle(outcome: "completed" | "interrupted" | "failed", error?: string): void {
    const turn = this.turn;
    if (!turn) return;
    this.turn = undefined;
    this.cancelRequests();
    this.push(...this.mapper.end(outcome));
    const f = outcome === "failed" ? failureMessage(error ?? "Antigravity stopped with an error.", "Antigravity", WHERE) : undefined;
    if (f) this.push({ t: "item.open", key: `error-${turn.id}`, type: "error", payload: { text: f.text, ...(f.failure ? { failure: f.failure } : {}) }, status: "completed", streaming: false });
    this.push({ t: "turn.settled", providerTurnId: turn.id, outcome, ...(f ? { message: f.text, ...(f.failure ? { failure: f.failure } : {}) } : {}) });
  }

  async steer(text: string, uuid: string): Promise<void> {
    if (!this.turn || !this.pending || this.turn.interrupted) throw new Error("No turn is running to take the message.");
    if (!this.steers) throw new Error("This Antigravity version queues messages sent during a turn.");
    this.send(await this.prompt({ text }));
    this.push({ t: "steer.delivered", promptUuid: uuid });
  }

  private cancelRequests(): void {
    for (const [id, answer] of [...this.requests]) {
      this.requests.delete(id);
      answer();
      this.push({ t: "request.resolved", requestId: id, by: "provider" });
    }
  }

  async interrupt(): Promise<void> {
    if (!this.turn || this.closed) return;
    this.turn.interrupted = true;
    this.cancelRequests();
    this.connection.notify("session/cancel", { sessionId: this.sessionId });
  }

  /** Allow or refuse without asking, from the thread's permission mode; null = ask the person. */
  private disposition(call: AcpToolCall): "allow" | "deny" | null {
    const mode = this.o.permissionMode ?? "auto";
    if (mode === "bypassPermissions") return "allow";
    if (mode === "plan") return call.kind === "read" || call.kind === "search" || call.kind === "think" ? "allow" : "deny";
    const own = antigravityMcpCall(call)?.server === "melon";
    if (own && (mode === "auto" || mode === "acceptEdits")) return "allow";
    if (mode === "acceptEdits" && call.kind === "edit") return "allow";
    return null;
  }

  private onRequest(method: string, params: Obj, id: number | string): Promise<unknown> {
    if (method !== "session/request_permission") return Promise.reject(new AcpError(`Melon doesn't handle ${method}`, -32601));
    const patch = obj(params.toolCall) as unknown as AcpToolCall;
    const call = this.mapper.toolCall(patch);
    const options = arr(params.options).map(obj);
    const cancelled = { outcome: { outcome: "cancelled" } };
    const selected = (optionId: unknown) => (str(optionId) ? { outcome: { outcome: "selected", optionId } } : cancelled);
    const pick = (...kinds: string[]) => kinds.map((k) => options.find((o) => o.kind === k)).find(Boolean)?.optionId;
    const question = str(patch.toolCallId).startsWith("interaction_");
    if (!question) {
      const auto = this.disposition(call);
      if (auto === "allow") return Promise.resolve(selected(pick("allow_once", "allow_always")));
      if (auto === "deny") return Promise.resolve(selected(pick("reject_once", "reject_always")));
    }
    const requestId = `${this.sessionId?.slice(0, 8)}.${String(id)}`;
    const q: AgentQuestion = {
      id: str(patch.toolCallId),
      header: "Question",
      question: str(patch.title) || "Choose an option.",
      options: options.map((o) => ({ label: str(o.name) || str(o.optionId) })),
    };
    return new Promise((resolve) => {
      this.requests.set(requestId, (d) => {
        if (!d) return resolve(cancelled);
        if (question) {
          const answer = d.decision === "allow" ? d.answers?.[q.id]?.[0] : undefined;
          return resolve(selected(options.find((o) => (str(o.name) || str(o.optionId)) === answer)?.optionId));
        }
        resolve(selected(d.decision === "allow" ? (d.remember ? pick("allow_always", "allow_once") : pick("allow_once", "allow_always")) : pick("reject_once", "reject_always")));
      });
      this.push(
        question
          ? { t: "request", requestId, kind: "question", resumable: false, payload: { questions: [q] } }
          : { t: "request", requestId, kind: "approval", resumable: false, payload: antigravityApproval(call) },
        { t: "live", phase: "waiting_on_you" },
      );
    });
  }

  async respond(providerRequestId: string, decision: PermissionDecision): Promise<void> {
    const answer = this.requests.get(providerRequestId);
    this.requests.delete(providerRequestId);
    answer?.(decision);
  }

  /** Model, thinking level and mode are applied before the next prompt. */
  async configure(o: { model?: string; effort?: string; permissionMode?: string }): Promise<boolean> {
    if (o.model) this.o.model = o.model;
    if (o.effort) this.o.effort = o.effort;
    if (o.permissionMode) this.o.permissionMode = o.permissionMode;
    return true;
  }

  async contextUsage(): Promise<ContextUsage | undefined> {
    return this.mapper.context;
  }

  private onExit(code: number | null): void {
    if (this.closed) return;
    this.closed = true;
    if (this.turn) this.settle(this.closing ? "interrupted" : "failed", `Antigravity exited unexpectedly (${code ?? "signal"}). ${this.connection.stderrTail.trim().slice(-300)}`);
    this.requests.clear();
    this.push({ t: "exit", ...(code !== null ? { code } : {}), ...(this.closing ? { reason: "released" } : {}) });
    this.events.close();
    this.resolveExit();
  }

  async release(): Promise<void> {
    if (this.closed) return this.exitedP;
    this.closing = true;
    this.connection.kill();
    await Promise.race([this.exitedP, new Promise((r) => setTimeout(r, 10_000).unref?.())]);
  }

  forceClose(): void {
    if (this.closed) return;
    this.closing = true;
    this.connection.kill();
  }

  exited(): Promise<void> {
    return this.exitedP;
  }
}
