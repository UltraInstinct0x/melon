/**
 * Turning a recording's sound into timed words (Whisper in a worker). `audioOf` reads a file's sound as 16 kHz mono.
 */
import type { FromWorker, ToWorker, WhisperWord } from "./whisperWorker.js";

export type { WhisperWord };

/** The sound of `blob` as 16 kHz mono samples (null when the file has none). */
export async function audioOf(blob: Blob): Promise<Float32Array | null> {
  try {
    const ctx = new OfflineAudioContext(1, 1, 16000);
    const buf = await ctx.decodeAudioData(await blob.arrayBuffer());
    return buf.getChannelData(0).slice();
  } catch {
    return null;
  }
}

/** Short, quiet, or empty sound isn't worth sending to the model. */
export function hasSpeechLevel(a: Float32Array): boolean {
  let peak = 0;
  for (let i = 0; i < a.length; i += 7) peak = Math.max(peak, Math.abs(a[i]!));
  return a.length > 16000 * 0.5 && peak > 0.01;
}

let worker: Worker | null = null;

export function transcribe(
  audio: Float32Array,
  opts: { language?: string | null; onStatus?: (s: string) => void; onProgress?: (done: number, total: number) => void; signal?: AbortSignal },
): Promise<WhisperWord[]> {
  worker?.terminate();
  const w = (worker = new Worker(new URL("./whisperWorker.ts", import.meta.url), { type: "module" }));
  return new Promise((resolve, reject) => {
    const stop = () => {
      w.terminate();
      if (worker === w) worker = null;
    };
    opts.signal?.addEventListener("abort", () => {
      stop();
      reject(new DOMException("canceled", "AbortError"));
    });
    w.onmessage = (ev: MessageEvent<FromWorker>) => {
      const m = ev.data;
      if (m.type === "status") opts.onStatus?.(m.text);
      else if (m.type === "progress") opts.onProgress?.(m.done, m.total);
      else if (m.type === "done") {
        stop();
        resolve(m.words);
      } else {
        stop();
        reject(new Error(m.message));
      }
    };
    w.onerror = (e) => {
      stop();
      reject(new Error(e.message || "The speech model failed to start."));
    };
    const msg: ToWorker = { type: "run", origin: location.origin, audio, language: opts.language ?? null };
    w.postMessage(msg, [audio.buffer]);
  });
}
