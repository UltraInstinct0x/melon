/**
 * The Downloads button in the sidebar's top strip, by the sidebar toggle (macOS: to the right of it, Windows / Linux: to its
 * left). It shows with the first download: arrow.down.circle, filled while one runs, popping and ringing when one arrives
 * (DownloadArrivalPulse).
 */
import { useEffect, useRef, useState } from "react";
import type { DownloadState } from "@melon/bridge";
import { Icon } from "./icons.js";

export function DownloadsToggle(props: { downloads: readonly DownloadState[]; show(): void; own?: boolean }) {
  const busy = props.downloads.some((d) => d.state === "active");
  const [arrived, setArrived] = useState(0);
  const seen = useRef(new Set(props.downloads.map((d) => d.id)));
  useEffect(() => {
    const fresh = props.downloads.some((d) => !seen.current.has(d.id));
    for (const d of props.downloads) seen.current.add(d.id);
    if (fresh) setArrived((n) => n + 1);
  }, [props.downloads]);
  if (!props.downloads.length) return null;
  return (
    <button
      key={arrived}
      aria-label="Downloads"
      title="Downloads"
      className={`toggle downloads-button${props.own ? " own" : ""}${busy ? " busy" : ""}${arrived ? " arrived" : ""}`}
      onClick={props.show}
    >
      <Icon name={busy ? "arrow.down.circle.fill" : "arrow.down.circle"} size={14} weight="medium" />
      <span className="ring" />
    </button>
  );
}
