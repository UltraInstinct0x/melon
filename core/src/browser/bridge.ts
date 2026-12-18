/**
 * Core → shell command channel for agent browser control (docs/BROWSER-MCP.md).
 *
 * The Core can't touch a web page itself: the native shell owns the tabs and the engine. So the shell keeps one long
 * poll open (`browser.next`), the Core queues a command for it (`request`), and the shell answers it
 * (`browser.respond`). Only a handful of primitives cross this line (tabs, evaluate script, screenshot); everything an
 * agent sees as a "snapshot" or an "action" is script the Core builds (scripts.ts) and runs through `tab.eval`, so
 * every platform's shell implements the same small surface.
 */
import { randomUUID } from "node:crypto";
import { RpcError } from "@melon/rpc-protocol";

export type BrowserOp =
  | "tabs.list"
  | "tab.open"
  | "tab.close"
  | "tab.select"
  | "tab.navigate"
  | "tab.back"
  | "tab.forward"
  | "tab.reload"
  | "tab.eval"
  | "tab.screenshot";

export interface BrowserCommand {
  id: string;
  op: BrowserOp;
  args: Record<string, unknown>;
}

export interface BrowserTab {
  id: string;
  title: string;
  url: string;
  spaceId?: string;
  active?: boolean;
  loading?: boolean;
}

/** How long a shell counts as attached after its last poll (a poll lasts at most POLL_MS). */
const ATTACHED_MS = 45_000;
export const POLL_MS = 25_000;
export const DEFAULT_TIMEOUT_MS = 30_000;
const MAX_QUEUE = 64;

interface Pending {
  cmd: BrowserCommand;
  settle: (v: { ok: true; result: unknown } | { ok: false; error: string }) => void;
  timer: NodeJS.Timeout;
  sent: boolean;
}

export class BrowserBridge {
  private pending = new Map<string, Pending>();
  private waiter: ((c: BrowserCommand | null) => void) | null = null;
  private lastPoll = 0;
  private onActivity = new Set<() => void>();
  /** The tabs each MCP client opened (clientId → tab ids): the only tabs it may use below full access. */
  private owned = new Map<string, Set<string>>();

  own(clientId: string, tabId: string): void {
    let s = this.owned.get(clientId);
    if (!s) this.owned.set(clientId, (s = new Set()));
    s.add(tabId);
  }
  owns(clientId: string, tabId: string): boolean {
    return !!this.owned.get(clientId)?.has(tabId);
  }
  ownedBy(clientId: string): string[] {
    return [...(this.owned.get(clientId) ?? [])];
  }
  disown(tabId: string): void {
    for (const s of this.owned.values()) s.delete(tabId);
  }

  /** A shell is attached (it polled recently). */
  get attached(): boolean {
    return Date.now() - this.lastPoll < ATTACHED_MS;
  }

  /** The shell's long poll: the next queued command, or null when `waitMs` passes with none. */
  next(waitMs: number): Promise<BrowserCommand | null> {
    this.lastPoll = Date.now();
    const queued = [...this.pending.values()].find((p) => !p.sent);
    if (queued) {
      queued.sent = true;
      return Promise.resolve(queued.cmd);
    }
    // A newer poll takes over from an older one (the shell restarted its loop): the old one returns empty.
    this.waiter?.(null);
    return new Promise<BrowserCommand | null>((resolve) => {
      const done = (c: BrowserCommand | null): void => {
        clearTimeout(t);
        if (this.waiter === done) this.waiter = null;
        this.lastPoll = Date.now();
        resolve(c);
      };
      const t = setTimeout(() => done(null), Math.max(0, Math.min(waitMs, POLL_MS)));
      this.waiter = done;
    });
  }

  /** The shell's answer to command `id`. Unknown ids (timed out meanwhile) are ignored. */
  respond(id: string, r: { ok: true; result: unknown } | { ok: false; error: string }): void {
    const p = this.pending.get(id);
    if (!p) return;
    clearTimeout(p.timer);
    this.pending.delete(id);
    p.settle(r);
  }

  /** Ask the shell to do `op`; rejects `unavailable` when no shell is attached, `timeout` when it doesn't answer. */
  request<T = unknown>(op: BrowserOp, args: Record<string, unknown> = {}, timeoutMs = DEFAULT_TIMEOUT_MS): Promise<T> {
    if (!this.attached) throw new RpcError("unavailable", "Melon's browser isn't available (the Melon app isn't running on this machine, or it's still starting).");
    if (this.pending.size >= MAX_QUEUE) throw new RpcError("rate_limited", "Too many browser commands are waiting. Try again in a moment.");
    const cmd: BrowserCommand = { id: randomUUID(), op, args };
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(cmd.id);
        reject(new RpcError("deadline_exceeded", `The browser didn't answer ${op} in ${Math.round(timeoutMs / 1000)} s.`));
      }, timeoutMs);
      const p: Pending = {
        cmd,
        timer,
        sent: false,
        settle: (r) => (r.ok ? resolve(r.result as T) : reject(new RpcError("internal", r.error))),
      };
      this.pending.set(cmd.id, p);
      const w = this.waiter;
      if (w) {
        p.sent = true;
        w(cmd);
      }
      for (const f of this.onActivity) f();
    });
  }

  /** Fail everything in flight (the Core is stopping). */
  dispose(): void {
    this.waiter?.(null);
    for (const [id, p] of this.pending) {
      clearTimeout(p.timer);
      p.settle({ ok: false, error: "Melon is shutting down." });
      this.pending.delete(id);
    }
  }
}
