/** A minimal Agent Client Protocol connection: newline-delimited JSON-RPC 2.0 over a child process's stdio. */
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";

type Obj = Record<string, unknown>;

export class AcpError extends Error {
  constructor(
    message: string,
    readonly code?: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export interface AcpSpawn {
  command: string;
  args: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export class AcpConnection {
  private child: ChildProcessWithoutNullStreams;
  private next = 1;
  private waiting = new Map<number, { resolve(v: unknown): void; reject(e: Error): void }>();
  private buffer = "";
  stderrTail = "";
  onNotification: (method: string, params: Obj) => void = () => {};
  onRequest: (method: string, params: Obj, id: number | string) => Promise<unknown> = async (method) => {
    throw new AcpError(`Melon doesn't handle ${method}`, -32601);
  };
  /** A line that isn't protocol (agy prints its sign-in link on stdout). */
  onText: (line: string) => void = () => {};
  onClose: (code: number | null) => void = () => {};
  readonly exited: Promise<void>;
  private ended = false;

  constructor(s: AcpSpawn) {
    this.child = spawn(s.command, s.args, { cwd: s.cwd, env: s.env, stdio: ["pipe", "pipe", "pipe"] });
    this.child.stdin.on("error", () => {});
    this.child.stdout.setEncoding("utf8");
    this.child.stdout.on("data", (d: string) => this.read(d));
    this.child.stderr.on("data", (d: Buffer) => (this.stderrTail = (this.stderrTail + d.toString()).slice(-4000)));
    let done!: () => void;
    this.exited = new Promise((r) => (done = r));
    const end = (code: number | null) => {
      if (this.ended) return;
      this.ended = true;
      const tail = this.stderrTail.trim().slice(-300);
      for (const w of this.waiting.values()) w.reject(new AcpError(`The agent process exited (${code ?? "signal"}).${tail ? ` ${tail}` : ""}`));
      this.waiting.clear();
      this.onClose(code);
      done();
    };
    this.child.once("close", end);
    this.child.once("error", (e) => {
      this.stderrTail = e.message;
      if (this.child.pid === undefined) end(null);
    });
  }

  get pid(): number | undefined {
    return this.child.pid;
  }

  private read(data: string): void {
    this.buffer += data;
    for (;;) {
      const nl = this.buffer.indexOf("\n");
      if (nl < 0) break;
      const line = this.buffer.slice(0, nl).trim();
      this.buffer = this.buffer.slice(nl + 1);
      if (!line) continue;
      let m: Obj;
      try {
        m = JSON.parse(line) as Obj;
      } catch {
        this.onText(line);
        continue;
      }
      this.receive(m);
    }
  }

  private receive(m: Obj): void {
    const id = m.id as number | string | undefined;
    if (typeof m.method === "string") {
      const params = (m.params ?? {}) as Obj;
      if (id === undefined) return this.onNotification(m.method, params);
      this.onRequest(m.method, params, id).then(
        (result) => this.write({ jsonrpc: "2.0", id, result: result ?? null }),
        (e: AcpError) => this.write({ jsonrpc: "2.0", id, error: { code: e.code ?? -32603, message: e.message } }),
      );
      return;
    }
    const w = typeof id === "number" ? this.waiting.get(id) : undefined;
    if (!w) return;
    this.waiting.delete(id as number);
    const error = m.error as { message?: string; code?: number; data?: unknown } | undefined;
    if (error) w.reject(new AcpError(error.message ?? "The agent refused the request.", error.code, error.data));
    else w.resolve(m.result);
  }

  private write(m: Obj): void {
    if (!this.ended && this.child.stdin.writable) this.child.stdin.write(JSON.stringify(m) + "\n");
  }

  request<T = Obj>(method: string, params: Obj, timeoutMs?: number): Promise<T> {
    const id = this.next++;
    return new Promise<T>((resolve, reject) => {
      if (this.ended) return reject(new AcpError("The agent process isn't running."));
      const timer = timeoutMs
        ? setTimeout(() => {
            this.waiting.delete(id);
            reject(new AcpError(`${method} wasn't answered within ${Math.round(timeoutMs / 1000)}s.`));
          }, timeoutMs)
        : undefined;
      this.waiting.set(id, {
        resolve: (v) => (clearTimeout(timer), resolve(v as T)),
        reject: (e) => (clearTimeout(timer), reject(e)),
      });
      this.write({ jsonrpc: "2.0", id, method, params });
    });
  }

  notify(method: string, params: Obj): void {
    this.write({ jsonrpc: "2.0", method, params });
  }

  kill(): void {
    this.child.kill("SIGTERM");
    const t = setTimeout(() => !this.ended && this.child.kill("SIGKILL"), 3000);
    t.unref?.();
  }
}
