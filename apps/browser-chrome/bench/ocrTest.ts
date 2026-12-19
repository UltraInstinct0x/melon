// Dev-only: reads text in a drawn picture and reports what looks private.
import { recognize } from "../src/panes/ocr.js";
import { findSensitive } from "../src/panes/sensitive.js";
const post = "http://127.0.0.1:8767";
const tag = new URLSearchParams(location.search).get("tag") ?? "ocr";
(async () => {
  const c = document.createElement("canvas");
  c.width = 1000;
  c.height = 320;
  const g = c.getContext("2d")!;
  g.fillStyle = "#fff";
  g.fillRect(0, 0, 1000, 320);
  g.fillStyle = "#111";
  g.font = "28px Helvetica, Arial, sans-serif";
  g.fillText("Hello team, ship it on Friday please.", 30, 50);
  g.fillText("Contact: jane.doe@example.com for access", 30, 110);
  g.fillText("ANTHROPIC_API_KEY=sk-ant-api03-Xk29fLm3Qp7ZrT8vB1nY", 30, 170);
  g.fillText("Server 192.168.12.40 password: hunter2secret", 30, 230);
  const t0 = performance.now();
  const lines = await recognize(c);
  const t1 = performance.now();
  const found = findSensitive(lines);
  await fetch(`${post}/ocr-${tag}.json`, { method: "POST", body: JSON.stringify({ ms: t1 - t0, text: lines.map((l) => l.words.map((w) => w.text).join(" ")), found: found.map((f) => [f.kind, f.text]) }) });
})().catch((e) => void fetch(`${post}/ocr-${tag}.json`, { method: "POST", body: JSON.stringify({ err: String(e) }) }));
