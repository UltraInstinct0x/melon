/** Key hints are written the Mac way; this says them as this computer's keyboard does. */
const APPLE = typeof navigator !== "undefined" && /Mac|iP(hone|ad|od)/.test(navigator.platform);

/** `⇧⌘Z` → `Ctrl+Shift+Z`, `⌘↩` → `Ctrl+Return` (unchanged on a Mac, iPhone or iPad). */
export function keys(hint: string, apple: boolean = APPLE): string {
  if (apple) return hint;
  return hint
    .replace(/(⇧?)⌘(⇧?)/g, (_, before, after) => (before || after ? "Ctrl+Shift+" : "Ctrl+"))
    .replace(/↩/g, "Return")
    .replace(/\+(?=$|[ )])/g, "");
}
