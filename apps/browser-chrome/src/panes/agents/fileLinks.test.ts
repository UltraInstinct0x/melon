import { describe, expect, it } from "vitest";
import { fileTarget, relativeTo, resolveAgainst } from "./markdown.js";

describe("file links in agent prose", () => {
  it("are relative to the conversation's folder, not the Space's", () => {
    expect(fileTarget("src/a.ts:12")).toEqual({ path: "src/a.ts", line: 12 });
    expect(resolveAgainst("src/a.ts", "/repo/app")).toBe("/repo/app/src/a.ts");
    expect(resolveAgainst("../lib/./b.ts", "/repo/app/")).toBe("/repo/lib/b.ts");
    expect(resolveAgainst("/abs/c.ts", "/repo")).toBe("/abs/c.ts");
    expect(resolveAgainst("src/a.ts", null)).toBe("src/a.ts");
  });
  it("keep a home-relative folder home-relative, and leave absolute and ~ links as they are", () => {
    expect(resolveAgainst("src/a.ts", "~/proj")).toBe("~/proj/src/a.ts");
    expect(resolveAgainst("../b.ts", "~/proj/app/")).toBe("~/proj/b.ts");
    expect(resolveAgainst("a.ts", "~")).toBe("~/a.ts");
    expect(resolveAgainst("~/x.md", "/repo")).toBe("~/x.md");
    expect(fileTarget("/Users/me/repo/a.ts#L3")).toEqual({ path: "/Users/me/repo/a.ts", line: 3 });
    expect(fileTarget("file:///Users/me/a%20b.ts")).toEqual({ path: "/Users/me/a b.ts" });
  });
  it("work for a Windows folder: the drive stays, slashes are forward, and the Space-relative part is cut off", () => {
    const cwd = "C:\\Users\\me\\proj";
    expect(resolveAgainst(".melon/attachments/a.png", cwd)).toBe("C:/Users/me/proj/.melon/attachments/a.png");
    expect(resolveAgainst("..\\lib\\b.ts", cwd + "\\app\\")).toBe("C:/Users/me/proj/lib/b.ts");
    expect(resolveAgainst("D:\\x\\c.ts", cwd)).toBe("D:/x/c.ts");
    expect(relativeTo("C:/Users/me/proj/src/a.ts", cwd)).toBe("src/a.ts");
    expect(relativeTo("C:/other/a.ts", cwd)).toBe("C:/other/a.ts");
    expect(relativeTo("/repo/app/src/a.ts", "/repo/app")).toBe("src/a.ts");
  });
});
