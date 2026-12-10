/**
 * The extensions pinned to the toolbar (macOS WebExtensionsManager.pinnedIds): the toolbar shows only these, and the
 * controls popover keeps all of them. One list for every Space and window, kept on this computer.
 */
import { useSyncExternalStore } from "react";

const KEY = "melon.pinnedExtensions";
const watchers = new Set<() => void>();

const read = () => localStorage.getItem(KEY) ?? "[]";

function watch(changed: () => void) {
  watchers.add(changed);
  // Another window pinned or unpinned one.
  const other = (e: StorageEvent) => e.key === KEY && changed();
  window.addEventListener("storage", other);
  return () => {
    watchers.delete(changed);
    window.removeEventListener("storage", other);
  };
}

function parse(text: string): string[] {
  try {
    const v: unknown = JSON.parse(text);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

export const isPinned = (id: string) => parse(read()).includes(id);

export function togglePinned(id: string) {
  const now = parse(read());
  localStorage.setItem(KEY, JSON.stringify(now.includes(id) ? now.filter((x) => x !== id) : [...now, id]));
  watchers.forEach((changed) => changed());
}

/** The pinned ids, kept current. */
export function usePinnedExtensions(): ReadonlySet<string> {
  return new Set(parse(useSyncExternalStore(watch, read)));
}
