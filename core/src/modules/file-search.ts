/**
 * The file explorer's search: names of files and folders anywhere below one folder, answered while the walk is still
 * running. A client asks with an `id` and asks again until `done`; the walk and what it has found stay here between
 * calls, so the next letter typed only ranks the names again.
 *
 * The walk is breadth first (what is near comes first) and leaves the big machine-made and hidden folders for last.
 */
import { spawn } from "node:child_process";
import type { Dirent } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { baseArgs, isSafeSshHost, sshBin } from "../remote/ssh.js";
import { sshEnv } from "../remote/sshAuth.js";
import { rootArg } from "./remote-fs.js";

/** Never listed by the file explorer. */
const HIDDEN = new Set([".git", ".DS_Store"]);
/** Searched after everything else (as are dot folders): large, and rarely what is being looked for. */
const HEAVY = new Set([
  "node_modules",
  "Library",
  "vendor",
  "target",
  "dist",
  "build",
  "out",
  "Pods",
  "DerivedData",
  "__pycache__",
  "venv",
]);

const MAX_ENTRIES = 300_000;
const MAX_WALK_MS = 60_000;
const CONCURRENCY = 24;
/** A search nobody asks about any more is stopped and forgotten. */
const IDLE_MS = 20_000;
const MAX_SESSIONS = 8;

/** One thing found: its path below the searched folder, with a trailing "/" for a folder. */
export type Walked = string;

export interface WalkSink {
  /** Add one entry; false = stop walking. */
  add(entry: Walked): boolean;
  readonly stopped: boolean;
}

export type Walker = (sink: WalkSink) => Promise<void>;

/** Walk a folder of this machine. Symlinks are listed, never followed. */
export function localWalker(top: string): Walker {
  return async (sink) => {
    const near: string[] = [""];
    const far: string[] = [];
    let nearAt = 0;
    let farAt = 0;
    let active = 0;
    await new Promise<void>((resolve) => {
      const visit = async (rel: string, later: boolean): Promise<void> => {
        let entries: Dirent[];
        try {
          entries = await readdir(rel ? join(top, rel) : top, { withFileTypes: true });
        } catch {
          return; // not ours to read, or gone meanwhile: the rest of the tree is still searched
        }
        for (const e of entries) {
          if (HIDDEN.has(e.name)) continue;
          const path = rel ? `${rel}/${e.name}` : e.name;
          const dir = e.isDirectory();
          if (!sink.add(dir ? `${path}/` : path)) return;
          if (dir) (later || HEAVY.has(e.name) || e.name.startsWith(".") ? far : near).push(path);
        }
      };
      const pump = (): void => {
        while (active < CONCURRENCY && !sink.stopped) {
          // Nothing from the "later" pile starts while a nearer folder is waiting or still being read.
          let rel: string | undefined = near[nearAt];
          let later = false;
          if (rel !== undefined) nearAt++;
          else {
            if (active > 0 && farAt === 0) break;
            rel = far[farAt];
            if (rel === undefined) break;
            farAt++;
            later = true;
          }
          active++;
          void visit(rel, later).finally(() => {
            active--;
            pump();
          });
        }
        if (active === 0 && (sink.stopped || (nearAt >= near.length && farAt >= far.length))) resolve();
      };
      pump();
    });
  };
}

const q = (s: string): string => `'${s.replace(/'/g, "'\\''")}'`;

/** The `find` that lists a remote folder: folders end in "/", the contents of heavy folders are left out. */
export function remoteFindCommand(root: string, dir: string): string {
  const hidden = [...HIDDEN].map((n) => `-name ${q(n)}`).join(" -o ");
  const heavy = [...HEAVY].map((n) => `-name ${q(n)}`).join(" -o ");
  const asDir = "-exec printf '%s/\\n' {} +";
  return (
    `cd ${rootArg(root)} && cd -- ${rootArg(dir || ".")} && ` +
    `find . \\( ${hidden} \\) -prune -o -type d \\( ${heavy} \\) -prune ${asDir} -o -type d ${asDir} -o -print 2>/dev/null`
  );
}

/** Walk a folder of an SSH host, entry by entry as `find` prints them. */
export function remoteWalker(host: string, root: string, dir: string): Walker {
  return (sink) =>
    new Promise<void>((resolve, reject) => {
      if (!isSafeSshHost(host)) return reject(new Error("invalid ssh host"));
      const p = spawn(sshBin(), [...baseArgs({}, host), host, remoteFindCommand(root, dir)], {
        stdio: ["ignore", "pipe", "pipe"],
        env: sshEnv(host),
      });
      let buf = "";
      let err = "";
      let seen = 0;
      const stopper = setInterval(() => sink.stopped && p.kill(), 250);
      p.stdout.setEncoding("utf8");
      p.stderr.setEncoding("utf8");
      p.stderr.on("data", (d: string) => (err += d));
      p.stdout.on("data", (chunk: string) => {
        buf += chunk;
        let from = 0;
        for (let i = buf.indexOf("\n"); i >= 0; i = buf.indexOf("\n", from)) {
          const line = buf.slice(from, i).replace(/\r$/, "");
          from = i + 1;
          if (!line || line === "./") continue;
          seen++;
          if (!sink.add(line.startsWith("./") ? line.slice(2) : line)) {
            p.kill();
            break;
          }
        }
        buf = buf.slice(from);
      });
      const end = (code: number | null): void => {
        clearInterval(stopper);
        // `find` exits non-zero when some folder can't be read; that is not a failed search.
        if (code !== 0 && !seen && !sink.stopped) reject(new Error(err.trim() || `ssh exit ${code}`));
        else resolve();
      };
      p.on("error", (e) => {
        err = e.message;
        end(-1);
      });
      p.on("close", end);
    });
}

/**
 * How well one entry matches a lower-cased query; -1 when it doesn't. The name counts first: whole, then start, then
 * part of it, then its letters in order. A query with a "/" is matched against the path.
 */
export function scoreEntry(entry: Walked, query: string): number {
  const path = (entry.endsWith("/") ? entry.slice(0, -1) : entry).toLowerCase();
  const name = path.slice(path.lastIndexOf("/") + 1);
  const byPath = query.includes("/");
  const text = byPath ? path : name;
  let score: number;
  if (text === query) score = 1000;
  else if (text.startsWith(query)) score = 800;
  else {
    const at = text.indexOf(query);
    if (at >= 0) score = /[\s._\-/]/.test(text[at - 1]!) ? 700 : 600;
    else {
      let from = 0;
      let prev = -1;
      let run = 0;
      for (const ch of query) {
        const i = text.indexOf(ch, from);
        if (i < 0) return -1;
        if (i === prev + 1) run++;
        prev = i;
        from = i + 1;
      }
      score = 300 + Math.min(200, run * 10);
    }
  }
  let depth = 0;
  let later = 0;
  const folders = path.split("/");
  folders.pop();
  for (const f of folders) {
    depth++;
    // What the walk leaves for last (hidden and machine-made folders) ranks below what is out in the open.
    if (f.startsWith(".") || HEAVY.has(f)) later = 150;
  }
  return score - depth * 5 - later - Math.min(name.length, 200) * 0.1;
}

export interface FileSearchHit {
  /** Below the searched folder, no trailing "/". */
  path: string;
  kind: "file" | "dir";
}

export interface FileSearchState {
  hits: FileSearchHit[];
  /** Matches found so far (more than `hits` holds when there are many). */
  total: number;
  scanned: number;
  done: boolean;
  /** The walk stopped at its size or time limit: there may be more. */
  truncated: boolean;
  error?: string;
}

class Session implements WalkSink {
  private entries: Walked[] = [];
  stopped = false;
  private done = false;
  private truncated = false;
  private error: string | undefined;
  private started = Date.now();
  private query = "";
  private ranked = 0;
  private total = 0;
  private best: { entry: Walked; score: number }[] = [];
  private waiters = new Set<() => void>();
  idle: ReturnType<typeof setTimeout> | null = null;

  constructor(
    readonly where: string,
    walker: Walker,
  ) {
    void walker(this)
      .catch((e: unknown) => (this.error = e instanceof Error ? e.message : String(e)))
      .finally(() => {
        this.done = true;
        for (const w of this.waiters) w();
      });
  }

  add(entry: Walked): boolean {
    if (this.stopped) return false;
    this.entries.push(entry);
    if (this.entries.length >= MAX_ENTRIES || (this.entries.length % 512 === 0 && Date.now() - this.started > MAX_WALK_MS)) {
      this.truncated = true;
      this.stopped = true;
      return false;
    }
    return true;
  }

  /** Resolves after `ms`, or as soon as the walk ends. */
  wait(ms: number): Promise<void> {
    if (this.done) return Promise.resolve();
    return new Promise((resolve) => {
      const finish = (): void => {
        clearTimeout(timer);
        this.waiters.delete(finish);
        resolve();
      };
      const timer = setTimeout(finish, ms);
      this.waiters.add(finish);
    });
  }

  private trim(limit: number): void {
    this.best.sort((a, b) => b.score - a.score || a.entry.localeCompare(b.entry));
    if (this.best.length > limit) this.best.length = limit;
  }

  state(query: string, limit: number): FileSearchState {
    if (query !== this.query) {
      this.query = query;
      this.ranked = 0;
      this.total = 0;
      this.best = [];
    }
    // Only what arrived since the last call is ranked.
    for (; query && this.ranked < this.entries.length; this.ranked++) {
      const entry = this.entries[this.ranked]!;
      const score = scoreEntry(entry, query);
      if (score < 0) continue;
      this.total++;
      this.best.push({ entry, score });
      if (this.best.length >= limit * 4) this.trim(limit);
    }
    this.trim(limit);
    return {
      hits: this.best.map(({ entry }) =>
        entry.endsWith("/") ? { path: entry.slice(0, -1), kind: "dir" } : { path: entry, kind: "file" },
      ),
      total: this.total,
      scanned: this.entries.length,
      done: this.done,
      truncated: this.truncated,
      ...(this.error ? { error: this.error } : {}),
    };
  }

  stop(): void {
    this.stopped = true;
    if (this.idle) clearTimeout(this.idle);
  }
}

export class FileSearches {
  private sessions = new Map<string, Session>();

  /** Stop and forget one search. */
  cancel(key: string): void {
    this.sessions.get(key)?.stop();
    this.sessions.delete(key);
  }

  /**
   * What the search `key` has for `query` now, starting its walk on first use (or when `where` changed). Waits a moment
   * for the walk, so a client can simply ask again until `done`.
   */
  async poll(key: string, where: string, walker: () => Walker, query: string, limit: number): Promise<FileSearchState> {
    let s = this.sessions.get(key);
    const fresh = !s || s.where !== where;
    if (fresh) {
      this.cancel(key);
      if (this.sessions.size >= MAX_SESSIONS) this.cancel(this.sessions.keys().next().value!);
      s = new Session(where, walker());
      this.sessions.set(key, s);
    }
    const session = s!;
    if (session.idle) clearTimeout(session.idle);
    session.idle = setTimeout(() => this.cancel(key), IDLE_MS);
    session.idle.unref?.();
    const needle = query.trim().toLowerCase();
    // The first answer comes quickly; later ones give the walk time to find something new.
    await session.wait(fresh ? 60 : 200);
    return session.state(needle, limit);
  }

  dispose(): void {
    for (const key of [...this.sessions.keys()]) this.cancel(key);
  }
}
