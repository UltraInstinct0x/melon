/**
 * Dev-only benchmark for the Video Studio's export (not shipped): builds the studio's real scene (same builders and
 * layer classes) from synthetic clips, exports it and reports where the time goes. Driven by the query string:
 *   ?assets=<base url>&post=<url to POST results to>&cam=1&glass=1&long=1920&seconds=8&shots=1&tag=baseline
 */
import BrowserRenderer, { LayerRasterizer, RuntimeGroupLayer } from "@videoflow/renderer-browser";
import { buildScene } from "../src/panes/videoScene.js";
import { exportScene, fitEncodableSize, recordSceneRealtime, probeClip, setSceneCanvas } from "../src/panes/vfRender.js";
import { installMelonLayers } from "../src/panes/vfLayers.js";
import { computeGeo, paintAnnotations, paintGlass, paintPlate, paintWatermark, type FrameOpts } from "../src/panes/editorCompose.js";
import { DEFAULT_STYLE, exportSize, aspectById } from "../src/panes/studioStyle.js";

const q = new URLSearchParams(location.search);
const assets = q.get("assets") ?? "http://127.0.0.1:8767";
const post = q.get("post") ?? "http://127.0.0.1:8767";
const tag = q.get("tag") ?? "run";
const withCam = q.get("cam") !== "0";
const glass = q.get("glass") === "1";
const long = Number(q.get("long") ?? 1920);
const seconds = Number(q.get("seconds") ?? 8);
const shots = q.get("shots") === "1";
const log = (s: string) => {
  document.getElementById("log")!.textContent += s + "\n";
};

// ── Timing hooks ────────────────────────────────────────────────────────────────────────────────────
const acc = new Map<string, { ms: number; n: number }>();
const add = (k: string, ms: number) => {
  const a = acc.get(k) ?? { ms: 0, n: 0 };
  a.ms += ms;
  a.n++;
  acc.set(k, a);
};
function timed<T extends (...a: any[]) => any>(key: string, fn: T): T {
  return (async function (this: unknown, ...a: unknown[]) {
    const t = performance.now();
    try {
      return await fn.apply(this, a);
    } finally {
      add(key, performance.now() - t);
    }
  }) as unknown as T;
}
const proto = BrowserRenderer.prototype as any;
proto.captureFrame = timed("captureFrame", proto.captureFrame);
proto.renderAudio = timed("renderAudio", proto.renderAudio);
proto.compositeLayerInto = timed("compositeLayerInto", proto.compositeLayerInto);
// How each layer is rasterised: tier 1 = a canvas drawImage, tier 3 = the SVG foreignObject path.
const lp = LayerRasterizer.prototype as any;
const raster = { foreignObject: 0, tier1Direct: 0, tier1Surface: 0 };
const pick = lp.pickRasterTier;
lp.pickRasterTier = function (this: any, layer: any, props: any) {
  const t = pick.call(this, layer, props);
  if (t !== 1) raster.foreignObject++;
  return t;
};
const fo = lp.rasterizeForeignObject;
lp.rasterizeForeignObject = function (this: any, ...a: any[]) {
  (raster as any).foreignObjectCalls = ((raster as any).foreignObjectCalls ?? 0) + 1;
  return fo.apply(this, a);
};
const dd = lp.drawDirectInto;
lp.drawDirectInto = function (this: any, ...a: any[]) {
  raster.tier1Direct++;
  return dd.apply(this, a);
};
const gp = RuntimeGroupLayer.prototype as any;
const gRender = gp.renderFrame;
gp.renderFrame = async function (this: any, f: number) {
  for (const c of this.children) {
    if (!c.__timed) {
      c.__timed = true;
      c.renderFrame = timed(`child:${c.json.id}`, c.renderFrame.bind(c));
    }
  }
  return timed("group.renderFrame", gRender).call(this, f);
};

async function main() {
  installMelonLayers();
  log(`tag=${tag} cam=${withCam} glass=${glass} long=${long} seconds=${seconds}`);
  const screenUrl = `${assets}/${q.get("screen") ?? (glass ? "screen-stacked.mp4" : "screen.mp4")}`;
  const camUrl = `${assets}/${q.get("camfile") ?? "cam.mp4"}`;
  const rec = await probeClip(screenUrl, glass);
  const camStyle = (q.get("camstyle") ?? "circle-ring") as "circle-ring" | "circle" | "squircle-ring" | "squircle" | "cutout";
  const cam = withCam ? await probeClip(camStyle === "cutout" ? `${assets}/cam-stacked.mp4` : camUrl, camStyle === "cutout") : null;
  const camCut = camStyle === "cutout" && cam ? `${assets}/cam-stacked.mp4` : null;
  const sw = rec.w;
  const sh = rec.h;
  const style = { ...DEFAULT_STYLE, padding: 90, radius: 28, shadow: "medium" as const, titleSize: 54, captionSize: 26 };
  const o: FrameOpts = { style, title: "Quarterly product update", caption: "Everything we shipped this month", ratio: null, mediaRadius: 0, glass: glass ? { pxPerPt: 2, tint: "rgba(30,30,40,0.25)" } : null };
  const geo = computeGeo(sw, sh, o);
  let out = exportSize(geo.w, geo.h, aspectById(style.aspect), { maxLong: long, even: true });
  if (q.get("fit") === "1") out = { ...out, ...(await fitEncodableSize(out.w, out.h)) };
  const k = out.w / geo.w;
  const part = (draw: (c: CanvasRenderingContext2D) => void) => {
    const c = document.createElement("canvas");
    c.width = out.w;
    c.height = out.h;
    const x = c.getContext("2d")!;
    x.scale(k, k);
    draw(x);
    return c;
  };
  const tPaint = performance.now();
  const bg = part((c) => paintPlate(c, geo, o, sw, sh, k));
  const gl = glass ? part((c) => paintGlass(c, geo, o, sw, sh, k)) : null;
  const ov = part((c) => {
    paintAnnotations(c, { geo, mediaW: sw, mediaH: sh, crop: null, annotations: [], draft: null });
    paintWatermark(c, geo, o, k);
  });
  const paintMs = performance.now() - tPaint;
  setSceneCanvas("b:bg", bg);
  if (gl) setSceneCanvas("b:glass", gl);
  setSceneCanvas("b:overlay", ov);
  const json = buildScene({
    width: out.w,
    height: out.h,
    fps: 30,
    background: "#000000",
    range: [Number(q.get("start") ?? 0), seconds],
    rec: { url: screenUrl, duration: rec.duration, alpha: glass, sound: false },
    rect: { x: geo.imgX * k, y: geo.imgY * k, w: sw * k, h: sh * k },
    radius: geo.clip ? geo.radius * k : 0,
    camera: cam ? { url: camUrl, offset: 0, duration: cam.duration, style: camStyle, cutoutUrl: camCut, size: 0.22, at: { x: 0.85, y: 0.8 }, voice: true } : null,
    canvases: { bg: "b:bg", glass: gl ? "b:glass" : null, overlay: "b:overlay" },
  });
  const result: Record<string, unknown> = { tag, out, seconds, frames: Math.round(seconds * 30), withCam, glass, paintMs: Math.round(paintMs) };

  if (shots) {
    class R extends BrowserRenderer {
      override async loadFont(): Promise<void> {}
    }
    const r = new R(structuredClone(json)) as any;
    await r.initLayers();
    for (const t of [0.5, seconds / 2, seconds - 0.5]) {
      const c: OffscreenCanvas = await r.captureFrame(Math.round(t * 30));
      const png = await c.convertToBlob({ type: "image/png" });
      await fetch(`${post}/shot-${tag}-${t.toFixed(1)}.png`, { method: "POST", body: png });
    }
    r.destroy();
    acc.clear();
    raster.foreignObject = raster.tier1Direct = 0;
    delete (raster as any).foreignObjectCalls;
  }

  if (q.get("preview") === "1") {
    // The live preview: play in a DomRenderer for a few seconds and count the frames it actually shows.
    const { ScenePreview } = await import("../src/panes/vfRender.js");
    const host = document.createElement("div");
    host.style.cssText = `position:fixed;left:0;top:0;width:${out.w / 2}px;height:${out.h / 2}px;overflow:hidden`;
    document.body.appendChild(host);
    const p = new ScenePreview(host);
    const tl = performance.now();
    await p.show(structuredClone(json));
    result.previewLoadMs = Math.round(performance.now() - tl);
    let frames = 0;
    let longTasks = 0;
    new PerformanceObserver((l) => (longTasks += l.getEntries().length)).observe({ entryTypes: ["longtask"] });
    p.dom.onFrame = () => frames++;
    const ts = performance.now();
    void p.dom.play();
    await new Promise((r) => setTimeout(r, 5000));
    const el = (performance.now() - ts) / 1000;
    p.dom.stop();
    result.previewFps = +(frames / el).toFixed(1);
    result.previewLongTasks = longTasks;
    await fetch(`${post}/result-${tag}.json`, { method: "POST", body: JSON.stringify(result, null, 1) });
    document.title = "DONE";
    return;
  }
  const t0 = performance.now();
  const blob = q.get("realtime") === "1" ? await recordSceneRealtime(structuredClone(json), "video/webm;codecs=vp9,opus") : await exportScene(structuredClone(json));
  const total = performance.now() - t0;
  result.totalMs = Math.round(total);
  result.fps = +((result.frames as number) / (total / 1000)).toFixed(1);
  result.bytes = blob.size;
  result.raster = raster;
  result.parts = Object.fromEntries([...acc].map(([k, v]) => [k, { totalMs: Math.round(v.ms), n: v.n, perMs: +(v.ms / v.n).toFixed(2) }]));
  await fetch(`${post}/result-${tag}.json`, { method: "POST", body: JSON.stringify(result, null, 1) });
  await fetch(`${post}/video-${tag}.mp4`, { method: "POST", body: blob });
  log(JSON.stringify(result, null, 1));
  document.title = "DONE";
}
main().catch(async (e) => {
  log("ERROR " + (e?.stack ?? e));
  await fetch(`${post}/result-${tag}.json`, { method: "POST", body: JSON.stringify({ tag, error: String(e?.stack ?? e) }) });
});
