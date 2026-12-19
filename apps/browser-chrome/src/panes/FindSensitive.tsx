import { useEffect, useRef, useState, type ReactNode } from "react";
import { TextButton } from "@melon/ui";
import { useOptionalClient } from "@melon/client";
import { ensureModel, fmtBytes, type ModelCaller } from "./modelHost.js";
import type { OcrLine } from "./sensitive.js";

/**
 * "Find private info": reads the text in the capture (downloading the text-recognition files the first time) and hands
 * what looks private to the pane. `task` does the pane's part and returns how many areas it hid.
 */
export function FindSensitive(props: {
  task: (recognize: (c: HTMLCanvasElement) => Promise<OcrLine[]>, progress: (done: number, total: number) => void, signal: AbortSignal) => Promise<number>;
  what: string;
}): ReactNode {
  const client = useOptionalClient();
  const [busy, setBusy] = useState<string | null>(null);
  const [pct, setPct] = useState<number | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const run = async () => {
    const ac = new AbortController();
    abort.current = ac;
    setNote(null);
    setBusy("Getting ready…");
    setPct(null);
    try {
      await ensureModel(
        client as unknown as ModelCaller | null,
        "ocr",
        (s) => {
          if (s.state === "downloading") {
            setBusy(`Downloading text recognition (${fmtBytes(s.total)}, once)…`);
            setPct(s.total ? s.received / s.total : null);
          }
        },
        ac.signal,
      );
      setBusy("Reading the text…");
      setPct(0);
      const { recognize } = await import("./ocr.js");
      const n = await props.task(recognize, (d, t) => setPct(t ? d / t : null), ac.signal);
      setNote(n ? `Hid ${n} private ${n === 1 ? "area" : "areas"}. Check them below.` : `Nothing private found in ${props.what}.`);
    } catch (e) {
      if (!(e instanceof DOMException && e.name === "AbortError")) setNote(e instanceof Error ? e.message : "Couldn't read the text.");
    } finally {
      setBusy(null);
      setPct(null);
      abort.current = null;
    }
  };

  return (
    <div className="sx-stack">
      {busy ? (
        <>
          <div className="vx-trimnote">
            {busy}
            {pct != null ? ` ${Math.round(pct * 100)}%` : ""}
          </div>
          <TextButton onClick={() => abort.current?.abort()}>Cancel</TextButton>
        </>
      ) : (
        <TextButton onClick={() => void run()} title="Finds emails, API keys, passwords, card and phone numbers">
          Find private info
        </TextButton>
      )}
      {note && <div className="vx-trimnote">{note}</div>}
    </div>
  );
}
