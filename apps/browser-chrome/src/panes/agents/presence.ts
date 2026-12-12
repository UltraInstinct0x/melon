/**
 * "I'm working in this session": a heartbeat to the Core while the page is in view and the person has moved the pointer,
 * typed or scrolled in the last five minutes. The Core counts the session as read for every device and keeps the
 * others quiet (no notification) while the heartbeat is fresh; `active: false` when it stops.
 */
import { useEffect } from "react";
import type { MelonClient } from "@melon/client";
import type { AgentRunId } from "@melon/types";

export const IDLE_MS = 5 * 60_000;
const BEAT_MS = 30_000;

/** Whether the person is working here: in view, and some input within `idleMs`. */
export const isWorking = (visible: boolean, lastInput: number, now: number, idleMs = IDLE_MS) => visible && lastInput > 0 && now - lastInput < idleMs;

export function usePresence(client: MelonClient, threadId: string | undefined, enabled: boolean): void {
  useEffect(() => {
    if (!threadId || !enabled) return;
    const id = threadId as AgentRunId;
    // Focus in this page means the person just came here (a keyboard shortcut in the shell sends no input to the page).
    let last = document.hasFocus() ? Date.now() : 0;
    let active = false;
    const say = (on: boolean) => void client.call("agents.present", { threadId: id, active: on }).catch(() => {});
    const beat = () => {
      const working = isWorking(document.visibilityState === "visible", last, Date.now());
      if (working) say(true);
      else if (active) say(false);
      active = working;
    };
    const touch = () => {
      last = Date.now();
      if (!active) beat();
    };
    const events = ["pointermove", "pointerdown", "keydown", "wheel", "touchstart"] as const;
    for (const e of events) window.addEventListener(e, touch, { passive: true, capture: true });
    document.addEventListener("visibilitychange", beat);
    window.addEventListener("focus", touch);
    const timer = setInterval(beat, BEAT_MS);
    beat();
    return () => {
      clearInterval(timer);
      for (const e of events) window.removeEventListener(e, touch, { capture: true });
      document.removeEventListener("visibilitychange", beat);
      window.removeEventListener("focus", touch);
      if (active) say(false);
    };
  }, [client, threadId, enabled]);
}
