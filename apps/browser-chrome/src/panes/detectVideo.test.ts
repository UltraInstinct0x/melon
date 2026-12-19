import { describe, expect, it } from "vitest";
import { trackFindings } from "./detectVideo.js";

const hit = (x: number) => ({ x, y: 0.1, w: 0.2, h: 0.05, kind: "email" as const });

describe("trackFindings", () => {
  it("joins the same place over time into one span", () => {
    const f = trackFindings([0, 0.5, 1, 1.5], [[hit(0.1)], [hit(0.1)], [hit(0.11)], []], 0.5, 10);
    expect(f).toHaveLength(1);
    expect(f[0]!.t0).toBe(0);
    expect(f[0]!.t1).toBeCloseTo(1.3, 5);
  });
  it("keeps two places apart and a gap ends a span", () => {
    const f = trackFindings([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5], [[hit(0.1)], [], [], [], [], [], [hit(0.1)], [hit(0.6)]], 0.5, 10);
    expect(f).toHaveLength(3);
  });
});
