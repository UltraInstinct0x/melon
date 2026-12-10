import { describe, expect, it } from "vitest";
import { keys } from "./keyHints.js";

describe("key hints", () => {
  it("keeps the Mac symbols on Apple devices", () => {
    expect(keys("Undo (⌘Z)", true)).toBe("Undo (⌘Z)");
  });
  it("names the keys of other keyboards", () => {
    expect(keys("Undo (⌘Z)", false)).toBe("Undo (Ctrl+Z)");
    expect(keys("Redo (⇧⌘Z)", false)).toBe("Redo (Ctrl+Shift+Z)");
    expect(keys("⌘↩ to steer", false)).toBe("Ctrl+Return to steer");
    expect(keys("Queue instead (⌘Return)", false)).toBe("Queue instead (Ctrl+Return)");
    expect(keys("⌘", false)).toBe("Ctrl");
  });
});
