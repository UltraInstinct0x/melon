import { describe, expect, it } from "vitest";
import { entropy, findSensitive, luhn, type OcrLine } from "./sensitive.js";

/** A line of words laid out at 10 px per character. */
const line = (text: string, y = 0): OcrLine => {
  let x = 0;
  return {
    words: text.split(" ").map((t) => {
      const w = { text: t, box: { x0: x, y0: y, x1: x + t.length * 10, y1: y + 12 } };
      x += (t.length + 1) * 10;
      return w;
    }),
  };
};
const kinds = (t: string) => findSensitive([line(t)]).map((f) => f.kind);

describe("sensitive text", () => {
  it("finds emails", () => {
    const [f] = findSensitive([line("Contact me at jane.doe+work@example.co.uk today")]);
    expect(f).toMatchObject({ kind: "email", text: "jane.doe+work@example.co.uk" });
    expect(f!.box.x0).toBe(140);
  });
  it("finds API keys by their prefixes", () => {
    expect(kinds("ANTHROPIC_API_KEY sk-ant-api03-AbCdEfGhIjKlMnOpQrStUv")).toContain("key");
    expect(kinds("token ghp_" + "a1B2c3D4e5F6g7H8i9J0k1L2m3N4o5P6q7R8")).toContain("key");
    expect(kinds("id AKIAIOSFODNN7EXAMPLE")).toContain("key");
    expect(kinds("-----BEGIN RSA PRIVATE KEY-----")).toContain("key");
  });
  it("finds JWTs and bearer tokens", () => {
    expect(kinds("eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTYifQ.SflKxwRJSMeKKF2QT4fw")).toEqual(["token"]);
    const [f] = findSensitive([line("Authorization: Bearer abcdef1234567890abcdef")]);
    expect(f?.text).toBe("abcdef1234567890abcdef");
  });
  it("hides only the value after password:", () => {
    const [f] = findSensitive([line("password: hunter2hunter2")]);
    expect(f).toMatchObject({ kind: "secret", text: "hunter2hunter2" });
    expect(f!.box.x0).toBeGreaterThanOrEqual(100);
  });
  it("finds card numbers that pass Luhn, not other digit runs", () => {
    expect(kinds("Card 4242 4242 4242 4242 exp")).toContain("card");
    expect(kinds("Order 1234 5678 9012 3456 shipped")).not.toContain("card");
    expect(luhn("4242424242424242")).toBe(true);
  });
  it("finds phone numbers and IPs, leaves plain numbers and versions", () => {
    expect(kinds("Call +1 (415) 555-2671 now")).toContain("phone");
    expect(kinds("ssh 192.168.1.20 ok")).toContain("ip");
    expect(kinds("Total 1234567890 items")).toEqual([]);
    expect(kinds("version 12.4.1 released")).toEqual([]);
    expect(kinds("999.1.1.1")).toEqual([]);
  });
  it("flags long random strings, not long words", () => {
    expect(kinds("key 9fA3kd0Zq81LmXv7TbRw2YcHe5NpUo4S")).toContain("token");
    expect(kinds("internationalizationconfigurationmanager")).toEqual([]);
    expect(entropy("aaaa")).toBe(0);
  });
  it("reports one finding where two rules overlap", () => {
    expect(findSensitive([line("secret=sk-" + "A1b2C3d4E5f6G7h8I9j0K1l2")])).toHaveLength(1);
  });
  it("is quiet on ordinary text", () => {
    expect(findSensitive([line("The quick brown fox jumps over the lazy dog 42 times")])).toEqual([]);
  });
});
