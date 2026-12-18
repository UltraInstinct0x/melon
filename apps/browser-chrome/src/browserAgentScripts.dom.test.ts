// @vitest-environment happy-dom
// The page-side scripts behind the browser_* MCP tools (core/src/browser/scripts.ts), run against a DOM. happy-dom has no
// layout, so every element is given a box; what is checked is the logic: refs, names, fill/click/select, stale refs.
import { beforeEach, describe, expect, it } from "vitest";
import { actScript, readScript, snapshotScript } from "../../../core/src/browser/scripts.js";

const run = <T = any>(js: string): T => (0, eval)(js) as T;

function box(el: Element, w = 100, h = 30): void {
  (el as HTMLElement).getBoundingClientRect = () => ({ x: 10, y: 10, left: 10, top: 10, right: 10 + w, bottom: 10 + h, width: w, height: h, toJSON() {} }) as DOMRect;
}

beforeEach(() => {
  delete (window as any).__melonAgent;
  document.body.innerHTML = `
    <h1>Shop</h1>
    <a id="a" href="https://example.com/cart">Cart</a>
    <label for="em">Email</label><input id="em" type="email" value="">
    <input id="pw" type="password" value="secret">
    <input id="cb" type="checkbox">
    <select id="sel"><option value="s">Small</option><option value="l">Large</option></select>
    <button id="buy">Buy now</button>
    <button id="off" disabled>Off</button>
    <div id="hid" style="display:none"><button>Hidden</button></div>
    <p>Some <b>text</b> here.</p>`;
  document.querySelectorAll("a,input,select,button").forEach((e) => { if (!e.closest("#hid")) box(e); });
  document.getElementById("buy")!.addEventListener("click", () => ((window as any).__bought = ((window as any).__bought || 0) + 1));
});

describe("snapshot", () => {
  it("lists visible interactive elements with refs, names and state; hides passwords", () => {
    const r = run(snapshotScript({ maxElements: 50, maxText: 500 }));
    const byName = Object.fromEntries(r.elements.map((e: any) => [e.name, e]));
    expect(byName["Cart"]).toMatchObject({ role: "link", href: "https://example.com/cart" });
    expect(byName["Email"]).toMatchObject({ role: "textbox", type: "email" });
    expect(byName["Buy now"].role).toBe("button");
    expect(r.elements.map((e: any) => e.ref)).toEqual(r.elements.map((_: any, i: number) => `e${i + 1}`));
    const pw = r.elements.find((e: any) => e.type === "password");
    expect(pw.value).toBe("(set)");
    expect(JSON.stringify(r)).not.toContain("secret");
    expect(r.elements.some((e: any) => e.name === "Hidden")).toBe(false);
    expect(r.text).toContain("Some text here.");
  });
  it("caps the element count and says so", () => {
    const r = run(snapshotScript({ maxElements: 2, maxText: 100 }));
    expect(r.elements).toHaveLength(2);
    expect(r.truncated).toBe(true);
  });
  it("a selector limits it; a missing one is an error", () => {
    expect(run(snapshotScript({ selector: "#nope", maxElements: 5, maxText: 10 })).error).toMatch(/No element/);
  });
});

describe("act", () => {
  const ref = (name: string) => run(snapshotScript({ maxElements: 50, maxText: 10 })).elements.find((e: any) => e.name === name).ref;

  it("click runs the page's handler", () => {
    const r = ref("Buy now");
    expect(run(actScript({ kind: "click", ref: r })).ok).toBe(true);
    expect((window as any).__bought).toBe(1);
  });
  it("fill sets the value through the native setter and fires input and change", () => {
    const events: string[] = [];
    const em = document.getElementById("em")!;
    em.addEventListener("input", () => events.push("input"));
    em.addEventListener("change", () => events.push("change"));
    expect(run(actScript({ kind: "fill", ref: ref("Email"), value: "a@b.c" })).ok).toBe(true);
    expect((em as HTMLInputElement).value).toBe("a@b.c");
    expect(events).toEqual(["input", "change"]);
  });
  it("select by value or label; an unknown option lists the real ones", () => {
    const sel = run(snapshotScript({ maxElements: 50, maxText: 10 })).elements.find((e: any) => e.role === "select").ref;
    expect(run(actScript({ kind: "select", ref: sel, value: "Large" })).ok).toBe(true);
    expect((document.getElementById("sel") as HTMLSelectElement).value).toBe("l");
    expect(run(actScript({ kind: "select", ref: sel, value: "Huge" })).error).toMatch(/Small|s/);
  });
  it("check and uncheck", () => {
    const cb = run(snapshotScript({ maxElements: 50, maxText: 10 })).elements.find((e: any) => e.role === "checkbox").ref;
    expect(run(actScript({ kind: "check", ref: cb })).ok).toBe(true);
    expect((document.getElementById("cb") as HTMLInputElement).checked).toBe(true);
    run(actScript({ kind: "uncheck", ref: cb }));
    expect((document.getElementById("cb") as HTMLInputElement).checked).toBe(false);
  });
  it("a disabled button is refused, not clicked", () => {
    const r = run(snapshotScript({ maxElements: 50, maxText: 10 }));
    const off = r.elements.find((e: any) => e.name === "Off");
    expect(off.disabled).toBe(true);
    expect(run(actScript({ kind: "click", ref: off.ref })).ok).toBe(false);
  });
  it("a ref from an older snapshot is refused, an unknown one too, and so is one for an element that is gone", () => {
    const old = run(snapshotScript({ maxElements: 50, maxText: 10 })).gen;
    const r = ref("Buy now");
    run(snapshotScript({ maxElements: 50, maxText: 10 }));
    expect(run(actScript({ kind: "click", ref: r, gen: old })).error).toMatch(/older snapshot/);
    expect(run(actScript({ kind: "click", ref: "e99" })).error).toMatch(/No element has the ref/);
    const b = ref("Buy now");
    document.getElementById("buy")!.remove();
    expect(run(actScript({ kind: "click", ref: b })).error).toMatch(/gone/);
  });
  it("by selector; and a selector string can't break out of the script", () => {
    expect(run(actScript({ kind: "click", selector: "#buy" })).ok).toBe(true);
    expect(run(actScript({ kind: "click", selector: '"); window.__pwned = 1; ("' })).ok).toBe(false);
    expect((window as any).__pwned).toBeUndefined();
    expect(run(actScript({ kind: "fill", ref: ref("Email"), value: '"); window.__pwned = 1; ("' })).ok).toBe(true);
    expect((window as any).__pwned).toBeUndefined();
  });
  it("press Enter in a field submits its form", () => {
    document.body.innerHTML = `<form id="f"><input id="q" type="text"></form>`;
    box(document.getElementById("q")!);
    let submitted = 0;
    document.getElementById("f")!.addEventListener("submit", (e) => { e.preventDefault(); submitted++; });
    (document.getElementById("q") as HTMLInputElement).focus();
    expect(run(actScript({ kind: "press", selector: "#q", value: "Enter" })).ok).toBe(true);
    expect(submitted).toBe(1);
  });
});

describe("read", () => {
  it("returns readable text with links as markdown, no scripts or hidden text", () => {
    document.body.innerHTML = `<main><h2>Title</h2><p>Hello <a href="https://x.test/">link</a></p><script>var a=1</script><div style="display:none">secret</div></main>`;
    const r = run(readScript({ maxChars: 1000, links: true }));
    expect(r.text).toContain("## Title");
    expect(r.text).toContain("[link](https://x.test/)");
    expect(r.text).not.toContain("var a");
    expect(r.text).not.toContain("secret");
  });
  it("cuts at maxChars and says so", () => {
    document.body.innerHTML = `<main>${"word ".repeat(500)}</main>`;
    const r = run(readScript({ maxChars: 100, links: false }));
    expect(r.text.length).toBe(100);
    expect(r.truncated).toBe(true);
  });
});
