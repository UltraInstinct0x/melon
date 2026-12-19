/**
 * Captions: grouping timed words into lines of a chosen length, editing their text, mapping them onto an edited
 * timeline (cut and sped-up parts), an .srt export, and drawing them in several styles. Times are seconds; a caption
 * is stored in the recording's own time and mapped to the project's time when the scene is built.
 */
export interface CapWord {
  text: string;
  t0: number;
  t1: number;
}
export interface Caption {
  id: string;
  t0: number;
  t1: number;
  words: CapWord[];
}

export const DEFAULT_MAX_CHARS = 26;
export const DEFAULT_MAX_LINES = 1;

const SENTENCE_END = /[.!?…]["')\]]?$/;
const CLAUSE_END = /[,;:–—]["')\]]?$/;
/** A silence this long ends a caption. */
const PAUSE = 0.8;
/** A caption stays up this long past its last word (unless the next one starts first). */
const LINGER = 0.4;
const MIN_SHOWN = 0.7;

let counter = 0;
const newId = (): string => `c${Date.now().toString(36)}${(counter++).toString(36)}`;

/** Group words into captions of at most `maxLines` lines of about `maxChars` letters, breaking at sentence ends,
 *  clauses and pauses when the caption is already fair-sized. */
export function groupWords(words: CapWord[], maxChars = DEFAULT_MAX_CHARS, maxLines = DEFAULT_MAX_LINES): Caption[] {
  const cap = Math.max(8, Math.round(maxChars)) * Math.max(1, Math.round(maxLines));
  const out: Caption[] = [];
  let cur: CapWord[] = [];
  const len = (ws: CapWord[]) => ws.reduce((n, w) => n + w.text.length, 0) + Math.max(0, ws.length - 1);
  const flush = () => {
    if (cur.length) out.push({ id: newId(), t0: cur[0]!.t0, t1: cur[cur.length - 1]!.t1, words: cur });
    cur = [];
  };
  for (const w of words) {
    const text = w.text.trim();
    if (!text) continue;
    const prev = cur[cur.length - 1];
    if (prev && w.t0 - prev.t1 > PAUSE) flush();
    if (cur.length && len(cur) + 1 + text.length > cap) flush();
    cur.push({ text, t0: w.t0, t1: Math.max(w.t1, w.t0 + 0.05) });
    const l = len(cur);
    const last = cur[cur.length - 1]!.text;
    if (SENTENCE_END.test(last) && l >= cap * 0.35) flush();
    else if (CLAUSE_END.test(last) && l >= cap * 0.7) flush();
  }
  flush();
  return settle(out);
}

/** Let each caption linger a little and keep them from overlapping. */
export function settle(caps: Caption[]): Caption[] {
  return caps.map((c, i) => {
    const next = caps[i + 1];
    const first = c.words[0]?.t0 ?? c.t0;
    const last = c.words[c.words.length - 1]?.t1 ?? c.t1;
    const want = Math.max(last + LINGER, first + MIN_SHOWN);
    return { ...c, t0: first, t1: next ? Math.min(want, Math.max(last, next.words[0]?.t0 ?? next.t0)) : want };
  });
}

/** Replace a caption's text. Same number of words: each keeps its timing. Otherwise the new words share the
 *  caption's span by their length. */
export function retext(c: Caption, text: string): Caption {
  const toks = text.split(/\s+/).filter(Boolean);
  if (!toks.length) return { ...c, words: [] };
  if (toks.length === c.words.length) return { ...c, words: c.words.map((w, i) => ({ ...w, text: toks[i]! })) };
  const t0 = c.words[0]?.t0 ?? c.t0;
  const t1 = c.words[c.words.length - 1]?.t1 ?? c.t1;
  const total = toks.reduce((n, t) => n + t.length + 1, 0);
  let at = t0;
  const words = toks.map((t) => {
    const d = ((t.length + 1) / total) * (t1 - t0);
    const w = { text: t, t0: at, t1: at + d };
    at += d;
    return w;
  });
  return { ...c, words };
}

export const textOf = (c: Caption): string => c.words.map((w) => w.text).join(" ");

/** Split a caption in two before word `k`. */
export function splitCaption(c: Caption, k: number): Caption[] {
  if (k <= 0 || k >= c.words.length) return [c];
  const a = c.words.slice(0, k);
  const b = c.words.slice(k);
  return [
    { id: newId(), t0: a[0]!.t0, t1: a[a.length - 1]!.t1 + LINGER, words: a },
    { id: newId(), t0: b[0]!.t0, t1: c.t1, words: b },
  ];
}

/** Join a caption with the one after it. */
export function joinCaptions(a: Caption, b: Caption): Caption {
  return { id: a.id, t0: a.t0, t1: b.t1, words: [...a.words, ...b.words] };
}

export interface Piece {
  /** Where the piece starts on the project timeline. */
  at: number;
  /** Its stretch of the recording. */
  a: number;
  b: number;
  speed: number;
}

/** Captions on the project's timeline: each word moves with the piece it sits in (cut-out words go; sped-up parts
 *  shorten). */
export function mapCaptions(caps: Caption[], pieces: Piece[]): Caption[] {
  const out: Caption[] = [];
  const at = (t: number, p: Piece) => p.at + (Math.min(Math.max(t, p.a), p.b) - p.a) / p.speed;
  for (const c of caps) {
    const words: CapWord[] = [];
    for (const w of c.words) {
      const mid = (w.t0 + w.t1) / 2;
      const p = pieces.find((x) => mid >= x.a && mid < x.b) ?? pieces.find((x) => mid === x.b);
      if (!p) continue;
      words.push({ text: w.text, t0: at(w.t0, p), t1: Math.max(at(w.t1, p), at(w.t0, p) + 0.04) });
    }
    if (!words.length) continue;
    const first = words[0]!.t0;
    const last = words[words.length - 1]!.t1;
    // The linger shrinks with a speed-up; never past the next piece boundary the caption doesn't belong to.
    const lingerEnd = last + (c.t1 - (c.words[c.words.length - 1]?.t1 ?? c.t1));
    out.push({ id: c.id, t0: first, t1: Math.max(lingerEnd, last), words });
  }
  // A speed-up can bring neighbours close: no overlaps.
  for (let i = 0; i + 1 < out.length; i++) out[i]!.t1 = Math.min(out[i]!.t1, Math.max(out[i]!.words[out[i]!.words.length - 1]!.t1, out[i + 1]!.words[0]!.t0));
  return out;
}

const pad = (n: number, w = 2) => String(Math.floor(n)).padStart(w, "0");
function stamp(t: number): string {
  const ms = Math.round(Math.max(0, t) * 1000);
  return `${pad(ms / 3600000)}:${pad((ms / 60000) % 60)}:${pad((ms / 1000) % 60)},${pad(ms % 1000, 3)}`;
}

/** SubRip text for `caps` (already on the timeline they should appear on). */
export function toSrt(caps: Caption[], maxChars = DEFAULT_MAX_CHARS): string {
  return (
    caps
      .filter((c) => c.words.length)
      .map((c, i) => {
        const lines = wrapWords(c.words.map((w) => w.text), maxChars).map((l) => l.join(" "));
        return `${i + 1}\n${stamp(c.t0)} --> ${stamp(Math.max(c.t1, c.t0 + 0.2))}\n${lines.join("\n")}\n`;
      })
      .join("\n") 
  );
}

/** Lines of about `maxChars` letters (a word is never split). */
export function wrapWords(words: string[], maxChars: number): string[][] {
  const lines: string[][] = [];
  let cur: string[] = [];
  let n = 0;
  for (const w of words) {
    if (cur.length && n + 1 + w.length > maxChars) {
      lines.push(cur);
      cur = [];
      n = 0;
    }
    n += (cur.length ? 1 : 0) + w.length;
    cur.push(w);
  }
  if (cur.length) lines.push(cur);
  return lines;
}

/** The caption showing at project time `t`. */
export function captionAt(caps: Caption[], t: number): Caption | null {
  for (const c of caps) if (t >= c.t0 && t < c.t1) return c;
  return null;
}
