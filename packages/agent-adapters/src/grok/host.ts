/** Melon's side of a Cursor SDK worker process: requests, events and its exit. */
import { fork, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import type { GrokError, GrokReply, GrokRequest } from "./protocol.js";

export interface GrokHostOptions {
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Tests: a module to load instead of `@cursor/sdk`. */
  sdkModule?: string;
}

export type GrokEvent = Extract<GrokReply, { event: string }>;

/** An error the SDK raised in the worker, with its HTTP status / code when it had one. */
export class GrokSdkError extends Error {
  readonly code?: string;
  readonly status?: number;
  constructor(e: GrokError) {
    super(e.message);
    this.name = e.name ?? "GrokSdkError";
    this.code = e.code;
    this.status = e.status;
  }
}

type DistributiveOmit<T, K extends keyof never> = T extends unknown ? Omit<T, K> : never;

export class GrokHost {
  private child: ChildProcess;
  private next = 1;
  private waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  private stderr = "";
  onEvent: (e: GrokEvent) => void = () => {};
  onExit: (code: number | null) => void = () => {};
  readonly exited: Promise<void>;

  constructor(o: GrokHostOptions = {}) {
    // The compiled single-binary Melon Server can't start a Node script of its own.
    if (process.versions.bun) throw new Error("Grok Build isn't available on this Melon Server yet.");
    const ts = import.meta.url.endsWith(".ts");
    const script = fileURLToPath(new URL(ts ? "./worker.ts" : "./worker.js", import.meta.url));
    this.child = fork(script, o.sdkModule ? [o.sdkModule] : [], {
      ...(o.cwd ? { cwd: o.cwd } : {}),
      env: { ...process.env, ...o.env },
      stdio: ["ignore", "ignore", "pipe", "ipc"],
    });
    this.child.stderr?.on("data", (d: Buffer) => (this.stderr = (this.stderr + d.toString()).slice(-4000)));
    let done!: () => void;
    this.exited = new Promise((r) => (done = r));
    const end = (code: number | null) => {
      for (const w of this.waiting.values()) w.reject(new Error(this.exitReason(code)));
      this.waiting.clear();
      this.onExit(code);
      done();
    };
    this.child.once("exit", end);
    this.child.once("error", (e) => {
      this.stderr = e.message;
      if (this.child.pid === undefined) end(null);
    });
    this.child.on("message", (m: GrokReply) => {
      if ("event" in m) return this.onEvent(m);
      const w = this.waiting.get(m.id);
      if (!w) return;
      this.waiting.delete(m.id);
      if (m.ok) w.resolve(m.result);
      else w.reject(new GrokSdkError(m.error));
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  exitReason(code: number | null): string {
    const tail = this.stderr.trim().slice(-300);
    return `Grok Build exited unexpectedly (${code ?? "signal"}).${tail ? ` ${tail}` : ""}`;
  }

  /** `onId` gets the request's id before it is sent (a run's events carry the id of its `send`). */
  request<T = unknown>(req: DistributiveOmit<GrokRequest, "id">, timeoutMs?: number, onId?: (id: number) => void): Promise<T> {
    const id = this.next++;
    onId?.(id);
    return new Promise<T>((resolve, reject) => {
      if (!this.child.connected) return reject(new Error(this.exitReason(this.child.exitCode)));
      const timer = timeoutMs
        ? setTimeout(() => {
            this.waiting.delete(id);
            reject(new Error(`Grok Build didn't answer within ${Math.round(timeoutMs / 1000)}s.`));
          }, timeoutMs)
        : undefined;
      this.waiting.set(id, {
        resolve: (v) => {
          clearTimeout(timer);
          resolve(v as T);
        },
        reject: (e) => {
          clearTimeout(timer);
          reject(e);
        },
      });
      this.child.send({ ...req, id } as GrokRequest);
    });
  }

  kill(): void {
    this.child.kill("SIGKILL");
  }
}
