/**
 * On-demand model files (speech and text recognition): downloaded once, on first use, from the models host, checked
 * against the sizes and SHA-256 hashes the app ships with, and kept under `<home>/models/<id>/<version>/`. The Studio
 * pages read them back over the Core's own HTTP route (`/models/<id>/<path>`), so the files never leave this Mac.
 */
import { createHash } from "node:crypto";
import { createWriteStream, existsSync, mkdirSync, readdirSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join, normalize, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ModelBundle, ModelFile, ModelStatus } from "./types.js";

export const DEFAULT_MODELS_BASE = "https://updates.melon.surf/models";

type Fetch = typeof fetch;

interface Job {
  state: "downloading" | "error";
  received: number;
  error?: string;
  abort: AbortController;
  done: Promise<void>;
}

export interface ModelStoreOptions {
  dir: string;
  bundles: ModelBundle[];
  /** Where the files are: `<base>/<id>/<version>/<path>`. */
  base?: string;
  fetchImpl?: Fetch;
}

const sha256File = (path: string): Promise<string> =>
  new Promise((resolve, reject) => {
    const h = createHash("sha256");
    import("node:fs").then(({ createReadStream }) =>
      createReadStream(path)
        .on("data", (c) => h.update(c))
        .on("end", () => resolve(h.digest("hex")))
        .on("error", reject),
    );
  });

export class ModelStore {
  private jobs = new Map<string, Job>();
  private base: string;
  private fetchImpl: Fetch;

  constructor(private o: ModelStoreOptions) {
    this.base = (o.base ?? DEFAULT_MODELS_BASE).replace(/\/+$/, "");
    this.fetchImpl = o.fetchImpl ?? fetch;
  }

  private bundle(id: string): ModelBundle {
    const b = this.o.bundles.find((x) => x.id === id);
    if (!b) throw new Error(`Unknown model "${id}".`);
    return b;
  }
  private root(b: ModelBundle): string {
    return join(this.o.dir, b.id, b.version);
  }
  private marker(b: ModelBundle): string {
    return join(this.root(b), ".complete");
  }

  isReady(id: string): boolean {
    const b = this.bundle(id);
    return existsSync(this.marker(b));
  }

  status(id: string): ModelStatus {
    const b = this.bundle(id);
    const base = { id: b.id, title: b.title, total: b.size };
    if (this.isReady(id)) return { ...base, state: "ready", received: b.size };
    const j = this.jobs.get(id);
    if (j) return { ...base, state: j.state, received: j.received, ...(j.error ? { error: j.error } : {}) };
    return { ...base, state: "missing", received: 0 };
  }

  /** A file of a ready bundle (never one outside it), or null. */
  filePath(id: string, rel: string): string | null {
    let b: ModelBundle;
    try {
      b = this.bundle(id);
    } catch {
      return null;
    }
    if (!this.isReady(id)) return null;
    const clean = normalize(rel).split(sep).join("/");
    if (clean.startsWith("../") || clean.startsWith("/") || !b.files.some((f) => f.path === clean)) return null;
    return join(this.root(b), clean);
  }

  /** Start the download if the bundle isn't there (a download already running is joined). */
  ensure(id: string): ModelStatus {
    const b = this.bundle(id);
    if (this.isReady(id)) return this.status(id);
    const running = this.jobs.get(id);
    if (running?.state === "downloading") return this.status(id);
    const abort = new AbortController();
    const job: Job = { state: "downloading", received: 0, abort, done: Promise.resolve() };
    this.jobs.set(id, job);
    job.done = this.download(b, job).then(
      () => void this.jobs.delete(id),
      (e: unknown) => {
        job.state = "error";
        job.error = abort.signal.aborted ? "Download canceled." : e instanceof Error ? e.message : String(e);
      },
    );
    return this.status(id);
  }

  /** Stop a running download (what's fetched so far is kept for next time). */
  cancel(id: string): void {
    this.jobs.get(id)?.abort.abort();
    this.jobs.delete(id);
  }

  remove(id: string): void {
    const b = this.bundle(id);
    this.cancel(id);
    rmSync(join(this.o.dir, b.id), { recursive: true, force: true });
  }

  /** Resolves when the running download ends (tests). */
  async settled(id: string): Promise<void> {
    await this.jobs.get(id)?.done;
  }

  private async download(b: ModelBundle, job: Job): Promise<void> {
    const root = this.root(b);
    mkdirSync(root, { recursive: true });
    for (const f of b.files) {
      const dest = join(root, f.path);
      if (await this.fileOk(dest, f)) {
        job.received += f.size;
        continue;
      }
      let last: unknown;
      for (let attempt = 0; attempt < 3; attempt++) {
        if (job.abort.signal.aborted) throw new Error("Download canceled.");
        const before = job.received;
        try {
          await this.fetchFile(b, f, dest, job);
          last = null;
          break;
        } catch (e) {
          job.received = before;
          last = e;
          if (job.abort.signal.aborted) throw e;
          await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
        }
      }
      if (last) throw last;
    }
    writeFileSync(this.marker(b), JSON.stringify({ id: b.id, version: b.version, at: new Date().toISOString() }));
    // Older versions of this bundle are not needed any more.
    try {
      for (const v of readdirSync(join(this.o.dir, b.id))) if (v !== b.version) rmSync(join(this.o.dir, b.id, v), { recursive: true, force: true });
    } catch {
      /* nothing to tidy */
    }
  }

  private async fileOk(path: string, f: ModelFile): Promise<boolean> {
    try {
      return statSync(path).size === f.size && (await sha256File(path)) === f.sha256;
    } catch {
      return false;
    }
  }

  private async fetchFile(b: ModelBundle, f: ModelFile, dest: string, job: Job): Promise<void> {
    mkdirSync(dirname(dest), { recursive: true });
    const url = `${this.base}/${b.id}/${b.version}/${f.path}`;
    const res = await this.fetchImpl(url, { signal: job.abort.signal });
    if (!res.ok || !res.body) throw new Error(`The model host answered ${res.status} for ${f.path}.`);
    const part = `${dest}.part`;
    const hash = createHash("sha256");
    let size = 0;
    const src = Readable.fromWeb(res.body as never);
    src.on("data", (c: Buffer) => {
      hash.update(c);
      size += c.length;
      job.received += c.length;
    });
    await pipeline(src, createWriteStream(part));
    if (size !== f.size || hash.digest("hex") !== f.sha256) {
      rmSync(part, { force: true });
      throw new Error(`${f.path} didn't download correctly.`);
    }
    renameSync(part, dest);
  }
}
