import { describe, expect, it } from "vitest";
import { captionAt, groupWords, joinCaptions, mapCaptions, retext, splitCaption, textOf, toSrt, wrapWords, type CapWord } from "./captions.js";

const words = (s: string, step = 0.4, start = 0): CapWord[] => s.split(" ").map((text, i) => ({ text, t0: start + i * step, t1: start + i * step + step * 0.9 }));

describe("groupWords", () => {
  it("keeps captions near the target length", () => {
    const caps = groupWords(words("one two three four five six seven eight nine ten eleven twelve"), 26, 1);
    expect(caps.length).toBeGreaterThan(1);
    for (const c of caps) expect(textOf(c).length).toBeLessThanOrEqual(26);
  });
  it("two lines holds twice as much", () => {
    const one = groupWords(words("one two three four five six seven eight nine ten eleven twelve"), 26, 1);
    const two = groupWords(words("one two three four five six seven eight nine ten eleven twelve"), 26, 2);
    expect(two.length).toBeLessThan(one.length);
  });
  it("breaks at a pause and at a sentence end", () => {
    const w = [...words("Hello there."), ...words("Next one", 0.4, 5)];
    expect(groupWords(w, 60, 1)).toHaveLength(2);
    expect(groupWords(words("Hello there. Next one", 0.4), 26, 1)).toHaveLength(2);
  });
  it("lets a caption linger without overlapping the next", () => {
    const caps = groupWords(words("alpha beta gamma delta epsilon zeta"), 12, 1);
    for (let i = 0; i + 1 < caps.length; i++) expect(caps[i]!.t1).toBeLessThanOrEqual(caps[i + 1]!.words[0]!.t0 + 1e-9);
  });
});

describe("editing", () => {
  it("keeps word timing when the count is unchanged and respreads otherwise", () => {
    const [c] = groupWords(words("hello wrld"), 40);
    expect(retext(c!, "hello world").words.map((w) => w.t0)).toEqual(c!.words.map((w) => w.t0));
    const r = retext(c!, "well hello there world");
    expect(r.words).toHaveLength(4);
    expect(r.words[0]!.t0).toBeCloseTo(c!.words[0]!.t0, 6);
  });
  it("splits and joins", () => {
    const [c] = groupWords(words("a b c d"), 40);
    const [x, y] = splitCaption(c!, 2);
    expect(textOf(x!)).toBe("a b");
    expect(textOf(joinCaptions(x!, y!))).toBe("a b c d");
  });
});

describe("mapCaptions", () => {
  it("drops cut words and shortens sped-up ones", () => {
    const [c] = groupWords(words("a b c d", 1), 40);
    // 0–2 s at 1×, then 2–4 s at 2× starting at 2 on the project.
    const m = mapCaptions([c!], [
      { at: 0, a: 0, b: 2, speed: 1 },
      { at: 2, a: 2, b: 4, speed: 2 },
    ]);
    expect(m[0]!.words[2]!.t0).toBeCloseTo(2, 5);
    expect(m[0]!.words[3]!.t0).toBeCloseTo(2.5, 5);
    const cut = mapCaptions([c!], [{ at: 0, a: 0, b: 2, speed: 1 }]);
    expect(textOf(cut[0]!)).toBe("a b");
  });
});

describe("srt and lookup", () => {
  it("writes numbered blocks", () => {
    const caps = groupWords(words("hello world"), 40);
    expect(toSrt(caps)).toMatch(/^1\n00:00:00,000 --> 00:00:\d\d,\d{3}\nhello world\n$/);
  });
  it("wraps by letters and finds the showing caption", () => {
    expect(wrapWords(["aaaa", "bbbb", "cccc"], 9)).toEqual([["aaaa", "bbbb"], ["cccc"]]);
    const caps = groupWords(words("hello world"), 40);
    expect(captionAt(caps, 0.1)).toBe(caps[0]);
    expect(captionAt(caps, 30)).toBeNull();
  });
});
