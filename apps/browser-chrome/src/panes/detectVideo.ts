/**
 * Finding private text in a recording: look at the picture about twice a second, read the text on frames that changed
 * since the last one read, and join what is found at the same place into one hidden area with a time span.
 * The joining is pure (`trackFindings`) so it is tested without a video.
 */
import { ALL_FORMATS, BlobSource, CanvasSink, Input } from "mediabunny";
import { findSensitive, type OcrLine, type SensitiveKind } from "./sensitive.js";

export interface Found {
  /** In shares of the frame. */
  x: number;
  y: number;
  w: number;
  h: number;
  t0: number;
  t1: number;
  kind: SensitiveKind;
}

interface Hit {
  x: number;
  y: number;
  w: number;
  h: number;
  kind: SensitiveKind;
}

const iou = (a: Hit, b: Hit): number => {
  const w = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
  if (w <= 0 || h <= 0) return 0;
  const i = w * h;
  return i / (a.w * a.h + b.w * b.h - i);
};

/** Joins the hits of successive sampled frames (`samples[i]` seen at `times[i]`) into areas shown over a span. `step` is
 *  the gap between samples; a span reaches half a step back and forth past its first and last sighting. */
export function trackFindings(times: number[], samples: Hit[][], step: number, duration: number): Found[] {
  const open: { box: Hit; t0: number; last: number }[] = [];
  const done: Found[] = [];
  const close = (o: { box: Hit; t0: number; last: number }) =>
    done.push({ ...o.box, t0: Math.max(0, o.t0 - step * 0.6), t1: Math.min(duration, o.last + step * 0.6) });
  for (let i = 0; i < samples.length; i++) {
    const t = times[i]!;
    const used = new Set<number>();
    for (const hit of samples[i]!) {
      let best = -1;
      let bi = 0.3;
      open.forEach((o, k) => {
        if (used.has(k)) return;
        const v = iou(o.box, hit);
        if (v > bi) {
          bi = v;
          best = k;
        }
      });
      if (best >= 0) {
        const o = open[best]!;
        used.add(best);
        // Grow the area to cover every sighting of it.
        const x0 = Math.min(o.box.x, hit.x);
        const y0 = Math.min(o.box.y, hit.y);
        const x1 = Math.max(o.box.x + o.box.w, hit.x + hit.w);
        const y1 = Math.max(o.box.y + o.box.h, hit.y + hit.h);
        o.box = { x: x0, y: y0, w: x1 - x0, h: y1 - y0, kind: o.box.kind };
        o.last = t;
      } else {
        open.push({ box: hit, t0: t, last: t });
        used.add(open.length - 1);
      }
    }
    // An area not seen for two samples is over.
    for (let k = open.length - 1; k >= 0; k--) {
      if (t - open[k]!.last > step * 2.5) {
        close(open[k]!);
        open.splice(k, 1);
      }
    }
  }
  for (const o of open) close(o);
  return done.sort((a, b) => a.t0 - b.t0);
}

const SMALL = 24;

/** A cheap fingerprint of a frame, to skip reading text on frames that look like the last one read. */
function fingerprint(c: HTMLCanvasElement | OffscreenCanvas, scratch: HTMLCanvasElement): Uint8ClampedArray {
  scratch.width = SMALL;
  scratch.height = SMALL;
  const g = scratch.getContext("2d", { willReadFrequently: true })!;
  g.drawImage(c as CanvasImageSource, 0, 0, SMALL, SMALL);
  return g.getImageData(0, 0, SMALL, SMALL).data.slice();
}
function differs(a: Uint8ClampedArray | null, b: Uint8ClampedArray): boolean {
  if (!a) return true;
  let sum = 0;
  for (let i = 0; i < a.length; i += 4) sum += Math.abs(a[i]! - b[i]!) + Math.abs(a[i + 1]! - b[i + 1]!) + Math.abs(a[i + 2]! - b[i + 2]!);
  return sum / (a.length / 4) > 6;
}

export interface DetectOptions {
  blob: Blob;
  /** Glass recordings carry colour on top and alpha below: read the top half. */
  stacked: boolean;
  duration: number;
  recognize: (c: HTMLCanvasElement) => Promise<OcrLine[]>;
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  /** Samples per second (default 2). */
  rate?: number;
}

export async function detectInVideo(o: DetectOptions): Promise<Found[]> {
  const input = new Input({ source: new BlobSource(o.blob), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    if (!track) throw new Error("This recording has no picture.");
    const srcW = track.displayWidth;
    const srcH = o.stacked ? Math.floor(track.displayHeight / 2) : track.displayHeight;
    const width = Math.min(srcW, 1600);
    const scale = width / srcW;
    const sink = new CanvasSink(track, { width, height: Math.round((o.stacked ? srcH * 2 : srcH) * scale), fit: "fill" });
    const step = 1 / (o.rate ?? 2);
    const times: number[] = [];
    for (let t = 0; t < o.duration; t += step) times.push(Math.min(t, Math.max(0, o.duration - 0.01)));
    const out = document.createElement("canvas");
    const scratch = document.createElement("canvas");
    let last: Uint8ClampedArray | null = null;
    let lastHits: Hit[] = [];
    const samples: Hit[][] = [];
    for (let i = 0; i < times.length; i++) {
      if (o.signal?.aborted) throw new DOMException("canceled", "AbortError");
      o.onProgress?.(i, times.length);
      const wrapped = await sink.getCanvas(times[i]!);
      if (!wrapped) {
        samples.push(lastHits);
        continue;
      }
      const src = wrapped.canvas as HTMLCanvasElement;
      out.width = src.width;
      out.height = o.stacked ? Math.floor(src.height / 2) : src.height;
      const g = out.getContext("2d")!;
      g.fillStyle = "#fff";
      g.fillRect(0, 0, out.width, out.height);
      g.drawImage(src as CanvasImageSource, 0, 0);
      const fp = fingerprint(out, scratch);
      if (differs(last, fp)) {
        last = fp;
        const lines = await o.recognize(out);
        lastHits = findSensitive(lines).map((f) => ({
          x: f.box.x0 / out.width,
          y: f.box.y0 / out.height,
          w: (f.box.x1 - f.box.x0) / out.width,
          h: (f.box.y1 - f.box.y0) / out.height,
          kind: f.kind,
        }));
      }
      samples.push(lastHits);
    }
    o.onProgress?.(times.length, times.length);
    return trackFindings(times, samples, step, o.duration);
  } finally {
    input.dispose();
  }
}
