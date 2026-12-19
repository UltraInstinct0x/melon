import { describe, expect, it } from "vitest";
import {
  hasEdits,
  initialSegs,
  keptDuration,
  normalize,
  outTimeAll,
  setCut,
  setSpeed,
  splitAt,
  srcTimeAll,
  trimBounds,
  trimEnd,
  trimStart,
} from "./videoSegments.js";

describe("segments", () => {
  it("splits and merges back", () => {
    const s = splitAt(initialSegs(10), 4);
    expect(s).toHaveLength(2);
    expect(normalize(s)).toHaveLength(1);
    expect(splitAt(initialSegs(10), 0.05)).toHaveLength(1);
  });
  it("durations follow cuts and speed", () => {
    let s = splitAt(splitAt(initialSegs(10), 2), 6); // 0-2, 2-6, 6-10
    s = setSpeed(s, 1, 2);
    expect(keptDuration(s)).toBeCloseTo(2 + 2 + 4);
    s = setCut(s, 2, true);
    expect(keptDuration(s)).toBeCloseTo(4);
    expect(hasEdits(s)).toBe(true);
  });
  it("never cuts the last kept piece", () => {
    const s = setCut(initialSegs(5), 0, true);
    expect(s[0]!.cut).toBe(false);
  });
  it("maps source time to the preview timeline and back", () => {
    const s = setSpeed(splitAt(initialSegs(10), 4), 1, 2); // 0-4 @1x, 4-10 @2x
    expect(outTimeAll(s, 4)).toBeCloseTo(4);
    expect(outTimeAll(s, 10)).toBeCloseTo(7);
    expect(srcTimeAll(s, 5)).toBeCloseTo(6);
    expect(srcTimeAll(s, outTimeAll(s, 7.3))).toBeCloseTo(7.3);
  });
  it("trim handles cut and restore", () => {
    let s = trimStart(initialSegs(10), 3);
    expect(trimBounds(s)).toEqual([3, 10]);
    expect(hasEdits(s)).toBe(false);
    s = trimEnd(s, 8);
    expect(trimBounds(s)).toEqual([3, 8]);
    s = trimStart(s, 1);
    expect(trimBounds(s)).toEqual([1, 8]);
    s = trimStart(s, 0);
    s = trimEnd(s, 10);
    expect(s).toHaveLength(1);
    expect(s[0]!.cut).toBe(false);
  });
  it("a middle cut is an edit and survives a start trim", () => {
    let s = splitAt(splitAt(initialSegs(10), 4), 6);
    s = setCut(s, 1, true);
    s = trimStart(s, 2);
    expect(trimBounds(s)).toEqual([2, 10]);
    expect(s.find((x) => x.a === 4 && x.b === 6)?.cut).toBe(true);
    expect(hasEdits(s)).toBe(true);
  });
});
