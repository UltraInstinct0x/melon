/**
 * Change the speed of sound without changing its pitch (WSOLA: overlap-add of Hann-windowed frames, each frame taken
 * from where it best continues the previous one). Used for the pieces of a recording that play faster or slower.
 * Pure Float32 in/out — no DOM.
 */

/** Frames the stretcher yields to the event loop between (so a long recording doesn't freeze the page). */
const YIELD_EVERY = 400;

/** Stretch every channel by `speed` (> 1 shorter and faster, < 1 longer and slower). */
export async function stretchChannels(channels: Float32Array[], sampleRate: number, speed: number): Promise<Float32Array[]> {
  if (!(speed > 0) || Math.abs(speed - 1) < 1e-3) return channels;
  const len = channels[0]?.length ?? 0;
  const outLen = Math.max(1, Math.floor(len / speed));
  const N = 2 * Math.round((sampleRate * 0.04) / 2); // ~40 ms frames
  const Hs = N / 2;
  const delta = Math.floor(N / 4);
  const win = new Float32Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / N)); // periodic Hann: 50 % overlap sums to 1
  // A mono mix to search in (the stretch itself is applied to every channel).
  const mono = new Float32Array(len);
  for (const ch of channels) for (let i = 0; i < len; i++) mono[i]! += ch[i]! / channels.length;
  const out = channels.map(() => new Float32Array(outLen + N));
  let prev = 0; // where in the input the previous frame was taken from
  for (let k = 0, frames = Math.ceil(outLen / Hs); k < frames; k++) {
    const nominal = Math.round(k * Hs * speed);
    let pos = nominal;
    if (k > 0) {
      // The natural continuation of the previous frame: what followed it in the input.
      const ref = prev + Hs;
      let best = -Infinity;
      for (let d = -delta; d <= delta; d += 2) {
        const cand = nominal + d;
        if (cand < 0 || cand + Hs > len) continue;
        let c = 0;
        for (let i = 0; i < Hs; i += 4) {
          const r = ref + i < len ? mono[ref + i]! : 0;
          c += r * mono[cand + i]!;
        }
        if (c > best) {
          best = c;
          pos = cand;
        }
      }
    }
    pos = Math.max(0, Math.min(pos, Math.max(0, len - 1)));
    const at = k * Hs;
    for (let c = 0; c < channels.length; c++) {
      const src = channels[c]!;
      const dst = out[c]!;
      const n = Math.min(N, len - pos);
      for (let i = 0; i < n; i++) dst[at + i]! += src[pos + i]! * win[i]!;
    }
    prev = pos;
    if (k % YIELD_EVERY === YIELD_EVERY - 1) await new Promise((r) => setTimeout(r, 0));
  }
  return out.map((o) => o.subarray(0, outLen));
}
