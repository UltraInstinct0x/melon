/**
 * The process that runs the Cursor SDK (Grok Build): one per session, plus short-lived ones for the account check and
 * sign-in. As in T3 Code, the SDK is kept out of the Core so its native helpers and stray rejections can't take the
 * Core down. Parts ported from T3 Code (MIT, Copyright (c) 2026 T3 Tools Inc.): CursorSdk.ts, CursorAgentSdk.ts.
 *
 * argv[2] replaces the SDK module (tests run a fake one).
 */
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { InteractionUpdate, Run, SDKAgent } from "@cursor/sdk";
import type { GrokError, GrokReply, GrokRequest } from "./protocol.js";

type Sdk = typeof import("@cursor/sdk");
type Sqlite = typeof import("@cursor/sdk/sqlite");

const SDK_MODULE = process.argv[2] || "@cursor/sdk";
const SHELL_SPAWN_MARKERS = ["dump_zsh_state", "dump_bash_state", "__CURSOR_SANDBOX_ENV_RESTORE"];

/** The SDK rejects promises nothing awaits in these cases; they are its own recovery, not a fault of the session. */
export function isHarmlessRejection(reason: unknown): boolean {
  if (!(reason instanceof Error)) return false;
  const e = reason as Error & { syscall?: unknown; spawnargs?: unknown; cause?: unknown };
  if (typeof e.syscall === "string" && e.syscall.startsWith("spawn") && Array.isArray(e.spawnargs))
    return e.spawnargs.some((a) => typeof a === "string" && SHELL_SPAWN_MARKERS.some((m) => a.includes(m)));
  if (e.name === "WriteIterableClosedError") return true;
  if (e.name === "ConnectError" && (e.cause as { code?: unknown } | undefined)?.code === "ERR_STREAM_WRITE_AFTER_END") return true;
  return e.name === "AbortError" && /^\s+at (?:\S+\.)?onStall\b/m.test(e.stack ?? "");
}

const toError = (e: unknown): GrokError => {
  const x = (e ?? {}) as { message?: unknown; name?: unknown; code?: unknown; status?: unknown };
  return {
    message: typeof x.message === "string" ? x.message : String(e),
    ...(typeof x.name === "string" ? { name: x.name } : {}),
    ...(typeof x.code === "string" ? { code: x.code } : {}),
    ...(typeof x.status === "number" ? { status: x.status } : {}),
  };
};

const send = (m: GrokReply): void => {
  if (process.connected) process.send?.(m);
};

/** Proxies without HTTP/2 need this Cursor CLI setting, which the SDK never reads itself. */
function useHttp1(): boolean {
  const env = process.env;
  const dir = env.CURSOR_CONFIG_DIR?.trim() || (env.XDG_CONFIG_HOME?.trim() ? join(env.XDG_CONFIG_HOME, "cursor") : join(homedir(), ".cursor"));
  try {
    return JSON.parse(readFileSync(join(dir, "cli-config.json"), "utf8"))?.network?.useHttp1ForAgent === true;
  } catch {
    return false;
  }
}

let loaded: Promise<Sdk> | undefined;
const sdk = (): Promise<Sdk> =>
  (loaded ??= import(SDK_MODULE).then((m: Sdk) => {
    if (useHttp1()) m.Cursor.configure({ local: { useHttp1ForAgent: true } });
    return m;
  }));

let agent: SDKAgent | undefined;
let run: Run | undefined;
/** A cancel that arrived while `send` was still starting. */
let cancelled = false;
let store: { dispose?(): Promise<void> | void } | undefined;

async function openStore(cwd: string | undefined): Promise<unknown> {
  if (!cwd || SDK_MODULE !== "@cursor/sdk") return undefined;
  const sqlite: Sqlite = await import("@cursor/sdk/sqlite");
  const opened = await sqlite.SqliteLocalAgentStore.open({ workspaceRef: cwd });
  // Melon keeps its own history; the SDK's per-delta run events would only grow the disk.
  store = Object.assign(opened as object, { persistRunEvents: false }) as typeof store;
  return store;
}

async function handle(req: GrokRequest): Promise<unknown> {
  switch (req.op) {
    case "account": {
      const { Cursor } = await sdk();
      const [me, models] = await Promise.all([Cursor.me({ apiKey: req.apiKey }), Cursor.models.list({ apiKey: req.apiKey })]);
      return { email: me.userEmail, apiKeyName: me.apiKeyName, models };
    }
    case "login": {
      const { Cursor } = await sdk();
      let saved: unknown;
      const memory = {
        load: async () => saved as never,
        save: async (c: unknown) => void (saved = c),
        clear: async () => void (saved = undefined),
      };
      await Cursor.auth.login({ openBrowser: false, store: memory, apiKeyName: req.apiKeyName, onLoginUrl: (url: string) => send({ event: "loginUrl", url }) });
      if (!saved) throw new Error("Grok Build sign-in finished without a credential.");
      return saved;
    }
    case "open": {
      const { Agent } = await sdk();
      const cwd = typeof req.options.local?.cwd === "string" ? req.options.local.cwd : undefined;
      const localStore = await openStore(cwd);
      const options = localStore ? { ...req.options, local: { ...req.options.local, store: localStore as never } } : req.options;
      agent = req.operation === "resume" ? await Agent.resume(req.agentId!, options) : await Agent.create(options);
      return { agentId: agent.agentId };
    }
    case "send": {
      if (!agent) throw new Error("The Grok Build session isn't open.");
      cancelled = false;
      const sendId = req.id;
      // Updates stay in order: the SDK awaits onDelta, and process.send queues.
      const onDelta = ({ update }: { update: InteractionUpdate }) => send({ event: "delta", sendId, update });
      const message = req.message.images?.length ? { text: req.message.text, images: req.message.images } : req.message.text;
      const started = req.summarize
        ? await agent.summarize()
        : await agent.send(message, { model: req.model, mode: req.mode, onDelta, ...(req.force ? { local: { force: true } } : {}) });
      if (cancelled) {
        await started.cancel().catch(() => {});
        throw Object.assign(new Error("The run was cancelled while starting."), { name: "AbortError" });
      }
      run = started;
      void started
        .wait()
        .then(
          (r) => send({ event: "runDone", sendId, result: { status: r.status, durationMs: r.durationMs, ...(r.error ? { error: toError(r.error) } : {}) } }),
          (e: unknown) => send({ event: "runDone", sendId, result: { status: "error", error: toError(e) } }),
        )
        .finally(() => {
          if (run === started) run = undefined;
        });
      return { runId: started.id };
    }
    case "steer":
      return run?.steer ? await run.steer(req.text) : "revert_to_followup";
    case "cancel":
      if (run) await run.cancel();
      else cancelled = true;
      return null;
    case "close":
      await run?.cancel().catch(() => {});
      agent?.close();
      await store?.dispose?.();
      return null;
  }
}

if (process.send) {
  process.on("unhandledRejection", (reason) => {
    console.error(reason);
    if (!isHarmlessRejection(reason)) process.exit(1);
  });
  process.on("message", (req: GrokRequest) => {
    handle(req).then(
      (result) => {
        send({ id: req.id, ok: true, result });
        // The SDK keeps handles open after a session is disposed.
        if (req.op === "close") setImmediate(() => process.exit(0));
      },
      (e: unknown) => send({ id: req.id, ok: false, error: toError(e) }),
    );
  });
  process.on("disconnect", () => process.exit(0));
}
