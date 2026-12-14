/**
 * One read per file, shared: the Quick Look panel, the preview window and Download all ask here. A read already under
 * way is joined (with its progress so far), and finished files are kept for a while so asking again costs one `fs.stat`.
 *
 * A file is known by its path, size and modification date, so a changed one is read afresh. The bytes are Blobs (held
 * by the browser, which moves big ones to disk), never one buffer in the page.
 */
import type { MelonClient } from "@melon/client";
import { fsStat, readFileBlob } from "./filesModel.js";

export interface FileData {
  blob: Blob;
  size: number;
  /** The first bytes, base64, for sniffing the type. */
  head: string;
}

export interface FetchOptions {
  onProgress?: (done: number, total: number) => void;
  /** Stop waiting. The read itself stops once nobody is waiting for it. */
  signal?: AbortSignal;
}

interface Waiter {
  onProgress?: (done: number, total: number) => void;
}

interface Job {
  waiters: Set<Waiter>;
  done: number;
  total: number;
  abort: AbortController;
  result: Promise<FileData>;
}

export interface FileStoreLimits {
  /** Finished files kept, in bytes (one bigger than this is shared while it's read, then dropped). */
  maxBytes: number;
  maxEntries: number;
  /** A file nobody asked for in this long is dropped. */
  ttlMs: number;
}

const LIMITS: FileStoreLimits = { maxBytes: 768 * 1024 * 1024, maxEntries: 32, ttlMs: 10 * 60_000 };

const cancelled = () => new Error("cancelled");

export class FileStore {
  private jobs = new Map<string, Job>();
  /** Oldest use first. */
  private kept = new Map<string, { data: FileData; at: number }>();
  private keptBytes = 0;
  private sweeper: ReturnType<typeof setTimeout> | null = null;
  private limits: FileStoreLimits;

  constructor(
    private client: MelonClient,
    limits: Partial<FileStoreLimits> = {},
  ) {
    this.limits = { ...LIMITS, ...limits };
  }

  /** What's held now (tests). */
  get stats(): { reading: number; kept: number; bytes: number } {
    return { reading: this.jobs.size, kept: this.kept.size, bytes: this.keptBytes };
  }

  async get(spaceId: string, path: string, o: FetchOptions = {}): Promise<FileData> {
    const stat = await fsStat(this.client, spaceId, path);
    if (o.signal?.aborted) throw cancelled();
    // Without a size and date there is no telling one version from the next: such a read is shared but not kept.
    const known = stat?.size !== undefined && stat.mtime !== undefined;
    const prefix = `${spaceId}\n${path}\n`;
    const key = `${prefix}${known ? `${stat.size}\n${stat.mtime}` : "?"}`;

    const hit = this.kept.get(key);
    if (hit) {
      this.kept.delete(key);
      this.kept.set(key, { data: hit.data, at: Date.now() });
      o.onProgress?.(hit.data.size, hit.data.size);
      return hit.data;
    }

    let job = this.jobs.get(key);
    if (!job) {
      this.dropPrefix(prefix); // an older version
      job = this.start(spaceId, path, key, known ? stat.size : undefined, stat?.mtime);
    }
    return this.wait(key, job, o);
  }

  /** A file (or a folder, with everything in it) is gone or changed: forget what was kept of it. */
  invalidate(spaceId: string, path: string): void {
    this.dropPrefix(`${spaceId}\n${path}\n`);
    this.dropPrefix(`${spaceId}\n${path}/`);
  }

  clear(): void {
    this.kept.clear();
    this.keptBytes = 0;
    if (this.sweeper) clearTimeout(this.sweeper);
    this.sweeper = null;
  }

  private start(spaceId: string, path: string, key: string, size: number | undefined, mtime: number | undefined): Job {
    const abort = new AbortController();
    const job: Job = { waiters: new Set(), done: 0, total: size ?? 0, abort, result: undefined as never };
    this.jobs.set(key, job);
    job.result = readFileBlob(this.client, spaceId, path, {
      signal: abort.signal,
      onProgress: (done, total) => {
        job.done = done;
        job.total = total;
        for (const w of job.waiters) w.onProgress?.(done, total);
      },
    })
      .then(async (r) => {
        const data = { blob: r.blob, size: r.size, head: r.head.slice(0, 64) };
        // Kept only if it is the version asked for, all of it: not one that changed while it was being read.
        if (size === data.size && data.blob.size === size) {
          const after = await fsStat(this.client, spaceId, path);
          if (after?.mtime === mtime && after?.size === size) this.keep(key, data);
        }
        return data;
      })
      .finally(() => {
        if (this.jobs.get(key) === job) this.jobs.delete(key);
      });
    job.result.catch(() => {}); // each waiter hears it; with none left there is nobody to tell
    return job;
  }

  private wait(key: string, job: Job, o: FetchOptions): Promise<FileData> {
    const waiter: Waiter = { onProgress: o.onProgress };
    job.waiters.add(waiter);
    if (job.done > 0) o.onProgress?.(job.done, job.total);
    return new Promise((resolve, reject) => {
      const leave = () => {
        job.waiters.delete(waiter);
        o.signal?.removeEventListener("abort", onAbort);
      };
      const onAbort = () => {
        leave();
        if (job.waiters.size === 0) {
          job.abort.abort();
          if (this.jobs.get(key) === job) this.jobs.delete(key);
        }
        reject(cancelled());
      };
      o.signal?.addEventListener("abort", onAbort, { once: true });
      job.result.then(
        (d) => {
          leave();
          resolve(d);
        },
        (e) => {
          leave();
          reject(e);
        },
      );
    });
  }

  private keep(key: string, data: FileData): void {
    if (data.blob.size > this.limits.maxBytes) return;
    this.drop(key);
    this.kept.set(key, { data, at: Date.now() });
    this.keptBytes += data.blob.size;
    for (const oldest of this.kept.keys()) {
      if (this.keptBytes <= this.limits.maxBytes && this.kept.size <= this.limits.maxEntries) break;
      this.drop(oldest);
    }
    this.sweepLater();
  }

  private drop(key: string): void {
    const e = this.kept.get(key);
    if (!e) return;
    this.keptBytes -= e.data.blob.size;
    this.kept.delete(key);
  }

  private dropPrefix(prefix: string): void {
    for (const key of [...this.kept.keys()]) if (key.startsWith(prefix)) this.drop(key);
  }

  private sweepLater(): void {
    if (this.sweeper || this.kept.size === 0) return;
    this.sweeper = setTimeout(() => {
      this.sweeper = null;
      const old = Date.now() - this.limits.ttlMs;
      for (const [key, e] of [...this.kept]) if (e.at <= old) this.drop(key);
      this.sweepLater();
    }, this.limits.ttlMs);
  }
}

const stores = new WeakMap<MelonClient, FileStore>();
/** The page's store. */
export function fileStore(client: MelonClient): FileStore {
  let s = stores.get(client);
  if (!s) stores.set(client, (s = new FileStore(client)));
  return s;
}
