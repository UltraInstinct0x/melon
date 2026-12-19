import { audioOf, transcribe } from "../src/panes/transcribe.js";
const post = "http://127.0.0.1:8767";
const tag = new URLSearchParams(location.search).get("tag") ?? "w";
const clip = new URLSearchParams(location.search).get("clip") ?? "speech";
(async () => {
  const blob = await (await fetch(`/clip/${clip}`)).blob();
  const a = await audioOf(blob);
  if (!a) throw new Error("no audio");
  const secs = a.length / 16000;
  const t0 = performance.now();
  const words = await transcribe(a, { onStatus: (s) => void fetch(`${post}/wlog-${tag}.txt`, { method: "POST", body: s + " @" + Math.round(performance.now() - t0) }) });
  await fetch(`${post}/w-${tag}.json`, { method: "POST", body: JSON.stringify({ secs, ms: performance.now() - t0, words }) });
})().catch((e) => void fetch(`${post}/w-${tag}.json`, { method: "POST", body: JSON.stringify({ err: String(e), stack: e?.stack }) }));
