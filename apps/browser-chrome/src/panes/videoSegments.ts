/**
 * The edit of a recording as segments: the source timeline cut at split points, each piece kept or cut, each with its
 * own speed. The timeline always shows the whole source; a cut piece stays on it (hatched) and just isn't exported.
 * Pure functions, no DOM — the pane, the scene builder and the tests share them.
 */
export interface Seg {
  /** Source seconds. */
  a: number;
  b: number;
  /** Playback speed: 1 = as recorded. */
  speed: number;
  cut: boolean;
}

/** No piece is shorter than this (seconds of source): a split closer to an edge than this is ignored. */
export const MIN_SEG = 0.1;
export const SPEEDS = [0.25, 0.5, 1, 1.5, 2, 4, 8] as const;
export const MIN_SPEED = 0.1;
export const MAX_SPEED = 16;

const EPS = 1e-6;

export const initialSegs = (duration: number): Seg[] => [{ a: 0, b: Math.max(0, duration), speed: 1, cut: false }];

export const clampSpeed = (s: number): number => Math.min(MAX_SPEED, Math.max(MIN_SPEED, Number.isFinite(s) ? s : 1));

/** Merge neighbours that are alike (same speed, both kept or both cut): a split that changes nothing disappears. */
export function normalize(segs: Seg[]): Seg[] {
  const out: Seg[] = [];
  for (const s of segs) {
    if (!(s.b - s.a > EPS)) continue;
    const last = out[out.length - 1];
    if (last && last.cut === s.cut && Math.abs(last.speed - s.speed) < EPS && Math.abs(last.b - s.a) < EPS) last.b = s.b;
    else out.push({ ...s });
  }
  return out;
}

/** The index of the piece holding source time `t` (the last one at the very end). */
export function indexAt(segs: Seg[], t: number): number {
  for (let i = 0; i < segs.length; i++) if (t >= segs[i]!.a - EPS && t < segs[i]!.b - EPS) return i;
  return segs.length - 1;
}

/** Cut the piece at `t` in two (not within MIN_SEG of its ends). */
export function splitAt(segs: Seg[], t: number): Seg[] {
  const i = indexAt(segs, t);
  const s = segs[i];
  if (!s || t - s.a < MIN_SEG || s.b - t < MIN_SEG) return segs;
  return [...segs.slice(0, i), { ...s, b: t }, { ...s, a: t }, ...segs.slice(i + 1)];
}

export function setSpeed(segs: Seg[], i: number, speed: number): Seg[] {
  return normalize(segs.map((s, k) => (k === i ? { ...s, speed: clampSpeed(speed) } : s)));
}

/** Cut or restore a piece. The last kept piece can't be cut (an empty video). */
export function setCut(segs: Seg[], i: number, cut: boolean): Seg[] {
  if (cut && segs.filter((s, k) => !s.cut && k !== i).length === 0) return segs;
  return normalize(segs.map((s, k) => (k === i ? { ...s, cut } : s)));
}

export const kept = (segs: Seg[]): Seg[] => segs.filter((s) => !s.cut);

/** Seconds a piece takes in the output. */
export const outLen = (s: Seg): number => (s.b - s.a) / s.speed;

/** The exported length. */
export const keptDuration = (segs: Seg[]): number => kept(segs).reduce((n, s) => n + outLen(s), 0);

/** Where each piece starts on a timeline made of `list` back to back. */
export function starts(list: Seg[]): number[] {
  let t = 0;
  return list.map((s) => {
    const at = t;
    t += outLen(s);
    return at;
  });
}

/** Source time → time on a timeline made of ALL the pieces back to back (the preview's: cut pieces play too, so a cut
 *  stretch can still be looked at). */
export function outTimeAll(segs: Seg[], src: number): number {
  const st = starts(segs);
  const i = indexAt(segs, src);
  const s = segs[i];
  if (!s) return 0;
  return st[i]! + (Math.min(Math.max(src, s.a), s.b) - s.a) / s.speed;
}

/** The inverse of `outTimeAll`. */
export function srcTimeAll(segs: Seg[], out: number): number {
  const st = starts(segs);
  for (let i = segs.length - 1; i >= 0; i--) {
    if (out >= st[i]! - EPS) {
      const s = segs[i]!;
      return Math.min(s.b, s.a + Math.max(0, out - st[i]!) * s.speed);
    }
  }
  return 0;
}

export const totalDurationAll = (segs: Seg[]): number => segs.reduce((n, s) => n + outLen(s), 0);

/** Where the kept material starts and ends on the source (the trim handles): the first kept piece's start and the last
 *  kept piece's end. */
export function trimBounds(segs: Seg[]): [number, number] {
  const k = kept(segs);
  return k.length ? [k[0]!.a, k[k.length - 1]!.b] : [0, 0];
}

/** Drag the start handle to `t`: everything before it is cut; a stretch that an earlier drag had cut and now lies after
 *  the handle is restored. */
export function trimStart(segs: Seg[], t: number): Seg[] {
  const [oldStart, end] = trimBounds(segs);
  const to = Math.min(Math.max(0, t), end - MIN_SEG);
  let list = splitAt(splitAt(segs, to), oldStart);
  list = list.map((s) => {
    if (s.b <= to + EPS) return { ...s, cut: true };
    if (s.a >= to - EPS && s.a < oldStart - EPS) return { ...s, cut: false };
    return s;
  });
  return normalize(list);
}

export function trimEnd(segs: Seg[], t: number): Seg[] {
  const [start, oldEnd] = trimBounds(segs);
  const to = Math.max(Math.min(t, segs[segs.length - 1]?.b ?? t), start + MIN_SEG);
  let list = splitAt(splitAt(segs, to), oldEnd);
  list = list.map((s) => {
    if (s.a >= to - EPS) return { ...s, cut: true };
    if (s.b <= to + EPS && s.b > oldEnd + EPS) return { ...s, cut: false };
    return s;
  });
  return normalize(list);
}

/** Anything beyond a plain trim: a cut in the middle or a speed change. (Used to refuse "save as is".) */
export function hasEdits(segs: Seg[]): boolean {
  const [a, b] = trimBounds(segs);
  return kept(segs).some((s) => Math.abs(s.speed - 1) > EPS) || kept(segs).some((s, i, k) => i > 0 && s.a - k[i - 1]!.b > EPS) || b < a;
}
