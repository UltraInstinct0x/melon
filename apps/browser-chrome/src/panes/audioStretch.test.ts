import { describe, expect, it } from "vitest";
import { stretchChannels } from "./audioStretch.js";

const sr = 16000;
const sine = (hz: number, sec: number) => Float32Array.from({ length: Math.round(sr * sec) }, (_, i) => 0.5 * Math.sin((2 * Math.PI * hz * i) / sr));
const freq = (s: Float32Array) => {
  let z = 0;
  for (let i = 1; i < s.length; i++) if (s[i - 1]! < 0 !== s[i]! < 0) z++;
  return z / 2 / (s.length / sr);
};
const rms = (s: Float32Array) => Math.sqrt(s.reduce((n, x) => n + x * x, 0) / s.length);

describe("stretchChannels", () => {
  it("makes it shorter at 2× and keeps the pitch and level", async () => {
    const [o] = await stretchChannels([sine(440, 2)], sr, 2);
    expect(o!.length).toBe(sr);
    expect(freq(o!.subarray(2000, o!.length - 2000))).toBeGreaterThan(425);
    expect(freq(o!.subarray(2000, o!.length - 2000))).toBeLessThan(455);
    expect(rms(o!.subarray(2000, o!.length - 2000))).toBeGreaterThan(0.3);
  });
  it("makes it longer at 0.5× and keeps the pitch", async () => {
    const [o] = await stretchChannels([sine(300, 1)], sr, 0.5);
    expect(o!.length).toBe(sr * 2);
    expect(Math.abs(freq(o!.subarray(2000, o!.length - 2000)) - 300)).toBeLessThan(15);
  });
  it("leaves 1× alone", async () => {
    const a = sine(200, 0.5);
    const [o] = await stretchChannels([a], sr, 1);
    expect(o).toBe(a);
  });
});
