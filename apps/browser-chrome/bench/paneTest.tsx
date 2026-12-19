// Dev-only: mounts the real Video Studio pane and drives its timeline like a user (drag the start handle, Export).
import { createRoot } from "react-dom/client";
import { VideoStudioPane } from "../src/panes/VideoStudioPane.js";

const post = "http://127.0.0.1:8767";
const tag = new URLSearchParams(location.search).get("tag") ?? "pane";
const log2 = (s: string) => void fetch(`${post}/log2-${tag}.txt`, { method: "POST", body: s });
const log = (s: string) => void fetch(`${post}/log-${tag}.txt`, { method: "POST", body: s });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const origCreate = URL.createObjectURL.bind(URL);
let saved: Blob | null = null;
URL.createObjectURL = (o: Blob | MediaSource) => {
  if (o instanceof Blob && o.size > 10000) saved = o;
  return origCreate(o as Blob);
};
createRoot(document.getElementById("root")!).render(<VideoStudioPane {...({ params: {}, api: {} } as any)} />);

(async () => {
  for (let i = 0; i < 100 && !document.querySelector(".vid-track"); i++) await sleep(200);
  await sleep(4000);
  const track = document.querySelector(".vid-track") as HTMLElement;
  const handle = document.querySelectorAll(".vid-handle")[0] as HTMLElement;
  const r = track.getBoundingClientRect();
  const fire = (el: Element, type: string, x: number) =>
    el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: r.top + 20, pointerId: 1, pointerType: "mouse", isPrimary: true }));
  const scn = new URLSearchParams(location.search).get("scenario") ?? "trim";
  const clickAt = async (frac: number) => {
    const seg = document.elementFromPoint(r.left + r.width * frac, r.top + 28) as HTMLElement;
    fire(seg, "pointerdown", r.left + r.width * frac);
    fire(seg, "pointerup", r.left + r.width * frac);
    await sleep(700);
  };
  const key = async (k: string) => {
    window.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
    await sleep(700);
  };
  if (scn === "trim") {
    const hr = handle.getBoundingClientRect();
    fire(handle, "pointerdown", hr.left + hr.width / 2);
    fire(handle, "pointermove", r.left + r.width * 0.25);
    fire(handle, "pointerup", r.left + r.width * 0.25);
  } else if (scn === "captions") {
    const gen = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Generate captions")) as HTMLButtonElement;
    gen.click();
    for (let i = 0; i < 120 && !document.querySelector(".vx-cap"); i++) await sleep(500);
    await sleep(800);
    const rows = [...document.querySelectorAll(".vx-cap-in")].map((n) => (n as HTMLInputElement).value);
    const tiles = document.querySelectorAll(".vx-cap-tile").length;
    void fetch(`${post}/log3-${tag}.txt`, { method: "POST", body: JSON.stringify({ rows, tiles }) });
  } else if (scn === "capdrag") {
    const gen = [...document.querySelectorAll("button")].find((b) => b.textContent?.includes("Generate captions")) as HTMLButtonElement;
    gen.click();
    for (let i = 0; i < 120 && !document.querySelector(".vx-cap"); i++) await sleep(500);
    await sleep(800);
    (document.querySelector(".vx-cap-t") as HTMLElement).click();
    await sleep(1500);
    const cv = document.querySelector(".vx-draw") as HTMLElement;
    const c = cv.getBoundingClientRect();
    const f2 = (type: string, fx: number, fy: number) => cv.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: c.left + c.width * fx, clientY: c.top + c.height * fy, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0, buttons: type === "pointerup" ? 0 : 1 }));
    const grab = async (fx: number, fy: number, tx: number, ty: number) => {
      f2("pointermove", fx, fy);
      await sleep(100);
      const cursor = cv.style.cursor;
      f2("pointerdown", fx, fy);
      await sleep(100);
      f2("pointermove", (fx + tx) / 2, (fy + ty) / 2);
      await sleep(100);
      f2("pointermove", tx, ty);
      await sleep(300);
      f2("pointerup", tx, ty);
      await sleep(500);
      return { cursor, look: localStorage.getItem("melon.studio.captionLook") };
    };
    const r1 = await grab(0.5, 0.86, 0.3, 0.4);
    const r2 = await grab(0.3, 0.4, 0.502, 0.503); // near the middle: pulled onto it
    void fetch(`${post}/log3-${tag}.txt`, { method: "POST", body: JSON.stringify({ r1, r2 }) });
    if (new URLSearchParams(location.search).get("hold") === "1") {
      await sleep(120000);
      return;
    }
    document.title = "DONE";
    return;
  } else if (scn === "play") {
    // 12 s clip: split at 4 s and 8 s, cut the middle piece, play from the start and watch the playhead and the button.
    await clickAt(4 / 12);
    await key("s");
    await clickAt(8 / 12);
    await key("s");
    await clickAt(6 / 12);
    await key("Delete");
    await clickAt(1 / 12);
    // The speed menu of the first piece, and a zoomed timeline for the thumbnails.
    const menuBtn = [...document.querySelectorAll(".vid-speedmenu .vid-tool")][0] as HTMLElement | undefined;
    menuBtn?.click();
    await sleep(300);
    const items = [...document.querySelectorAll(".vid-speeditem")].map((n) => n.textContent);
    (document.querySelectorAll(".vid-speeditem")[3] as HTMLElement | undefined)?.click(); // 1.5×
    await sleep(500);
    for (let i = 0; i < 5; i++) (document.querySelector('[aria-label="Zoom in"]') as HTMLElement).click();
    await sleep(800);
    const slots = document.querySelectorAll(".vid-strip span").length;
    const tile = document.querySelector(".vid-strip span") as HTMLElement | null;
    const tileSize = tile ? [tile.getBoundingClientRect().width, tile.getBoundingClientRect().height] : null;
    await clickAt(0.001);
    await sleep(500);
    const play = document.querySelector(".vid-play") as HTMLElement;
    play.click();
    const samples: string[] = [];
    for (let i = 0; i < 40; i++) {
      await sleep(250);
      samples.push(`${document.querySelector(".vid-tc")?.textContent?.split("/")[0]?.trim()}|${play.getAttribute("title")}`);
    }
    void fetch(`${post}/log3-${tag}.txt`, { method: "POST", body: JSON.stringify({ items, slots, tileSize, samples }) });
    if (new URLSearchParams(location.search).get("hold") === "1") {
      await sleep(120000);
      return;
    }
    document.title = "DONE";
    return;
  } else if (scn === "hide") {
    await key("b");
    const cv = document.querySelector(".vx-draw") as HTMLElement;
    const c = cv.getBoundingClientRect();
    const at = (fx: number, fy: number) => ({ x: c.left + c.width * fx, y: c.top + c.height * fy });
    const a = at(0.2, 0.3), b = at(0.45, 0.7);
    const f2 = (type: string, pt: { x: number; y: number }) => cv.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, clientX: pt.x, clientY: pt.y, pointerId: 1, pointerType: "mouse", isPrimary: true, button: 0 }));
    f2("pointerdown", a);
    await sleep(150);
    f2("pointermove", b);
    await sleep(150);
    f2("pointerup", b);
    await sleep(800);
    void fetch(`${post}/log3-${tag}.txt`, { method: "POST", body: JSON.stringify({ tool: document.querySelector(".sx-tool.is-on")?.getAttribute("aria-label"), hides: document.querySelectorAll(".vx-hide").length, cv: [c.left, c.top, c.width, c.height] }) });
  } else {
    // 12 s clip: split at 4 s and 8 s; the middle piece at 2x; the last piece cut. Expect 4 + 2 = 6 s.
    await clickAt(4 / 12);
    await key("s");
    await clickAt(8 / 12);
    await key("s");
    await clickAt(6 / 12);
    (document.querySelector(".vid-speedmenu .vid-tool") as HTMLElement).click();
    await sleep(300);
    ([...document.querySelectorAll(".vid-speeditem")].find((c) => c.textContent?.startsWith("2×")) as HTMLElement).click();
    await sleep(900);
    await clickAt(10 / 12);
    await key("Delete");
  }
  if (new URLSearchParams(location.search).get("hold") === "1") {
    await sleep(120000);
    return;
  }
  await sleep(500);
  const note = () => (document.querySelector(".vx-trimnote:last-of-type") as HTMLElement | null)?.textContent;
  const notes = [...document.querySelectorAll(".vx-trimnote")].map((n) => n.textContent);
  const btn = document.querySelector(".sx-act") as HTMLButtonElement;
  log2(JSON.stringify({ notes, button: btn?.textContent, tc: document.querySelector(".vid-tc")?.textContent }));
  saved = null;
  btn.click();
  for (let i = 0; i < 150 && !saved; i++) await sleep(300);
  log(saved ? `saved ${(saved as Blob).size}` : "NO SAVE");
  if (saved) await fetch(`${post}/video-${tag}.mp4`, { method: "POST", body: saved });
  document.title = "DONE";
})().catch((e) => log("ERR " + e));
void note;
