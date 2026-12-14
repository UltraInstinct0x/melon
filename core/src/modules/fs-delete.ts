/**
 * Deleting big folders without stalling the Core, and keeping a burst of file events from flooding the tools.
 *
 * Node's recursive `rm` queues an operation per entry on the small file thread pool all at once: for a large folder
 * every other file request (listings, the tools' own pages) waited until it was done. The removal runs outside it.
 */
import { spawn } from "node:child_process";
import { lstat, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import type { FsWatchEvent } from "@melon/types";

/** A folder with more entries than this is "big": its watcher is paused while it's removed. */
export const BIG_TREE = 500;

/** Whether the folder at `abs` holds more than `limit` entries (stops counting as soon as it knows). */
export async function isBigTree(abs: string, limit = BIG_TREE): Promise<boolean> {
  const queue = [abs];
  let seen = 0;
  for (let i = 0; i < queue.length; i++) {
    const entries = await readdir(queue[i]!, { withFileTypes: true }).catch(() => []);
    seen += entries.length;
    if (seen > limit) return true;
    for (const e of entries) if (e.isDirectory()) queue.push(join(queue[i]!, e.name));
  }
  return false;
}

/** `rm -rf`, as its own process. A symlink is removed, never followed. */
function removeWithRm(abs: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const p = spawn("rm", ["-rf", "--", abs], { stdio: ["ignore", "ignore", "pipe"] });
    let err = "";
    p.stderr.setEncoding("utf8");
    p.stderr.on("data", (d: string) => {
      if (err.length < 4000) err += d;
    });
    p.on("error", reject);
    p.on("close", (code) => {
      if (code === 0) return resolve();
      // The first couple of lines say what couldn't be removed; a big folder can fail thousands of times.
      reject(new Error(err.trim().split("\n").slice(0, 2).join("; ") || `rm exit ${code}`));
    });
  });
}

/** The same on Windows, which has no `rm`: a synchronous removal on a thread of its own. */
export function removeInWorker(abs: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const w = new Worker(
      "const { rmSync } = require('node:fs'); const { workerData } = require('node:worker_threads');" +
        "rmSync(workerData, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });",
      { eval: true, workerData: abs },
    );
    w.on("error", reject);
    w.on("exit", (code) => (code === 0 ? resolve() : reject(new Error(`delete worker exit ${code}`))));
  });
}

/** Remove a file, a link, or a folder with everything in it. A missing path is already removed. */
export async function removePath(abs: string): Promise<void> {
  const st = await lstat(abs).catch((e: NodeJS.ErrnoException) => {
    if (e.code === "ENOENT") return null;
    throw e;
  });
  if (!st) return;
  if (!st.isDirectory()) return rm(abs, { force: true });
  if (process.platform === "win32") return removeInWorker(abs);
  return removeWithRm(abs);
}

/** More events than this in one batch are told as "these folders changed". */
export const EVENT_BURST = 200;

/**
 * A burst (a build, a checkout, an `rm -rf` in a terminal) as one event per folder that changed, written as a change of
 * `<folder>/.`: a listener that looks at a path's parent folder finds the folder, as it would for any file in it.
 */
export function coalesceFsEvents(events: FsWatchEvent[], limit = EVENT_BURST): FsWatchEvent[] {
  if (events.length <= limit) return events;
  const folders = new Set<string>();
  for (const e of events) {
    const cut = Math.max(e.path.lastIndexOf("/"), e.path.lastIndexOf("\\"));
    folders.add(cut < 0 ? "." : e.path.slice(0, cut));
  }
  return [...folders].map((f) => ({ t: "change", path: `${f}/.` }));
}
