import { describe, expect, it } from "vitest";
import { IDLE_MS, isWorking } from "./presence.js";

describe("isWorking", () => {
  const now = 1_000_000_000;
  it("needs the page in view and input in the last five minutes", () => {
    expect(isWorking(true, now - 1_000, now)).toBe(true);
    expect(isWorking(true, now - IDLE_MS + 1, now)).toBe(true);
    expect(isWorking(true, now - IDLE_MS, now)).toBe(false);
    expect(isWorking(false, now - 1_000, now)).toBe(false);
    expect(isWorking(true, 0, now)).toBe(false);
  });
});
