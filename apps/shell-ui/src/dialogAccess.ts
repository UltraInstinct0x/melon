/**
 * Keyboard and screen-reader behaviour shared by every dialog of the shell UI (anything with role="dialog" or "alertdialog"),
 * so each one does not have to repeat it (the Mac gets this from AppKit's sheets and panels):
 *
 * - a modal dialog (a sheet over the window, an alert) is marked `aria-modal`, so a screen reader leaves the page behind it;
 * - when a dialog appears, keyboard focus moves into it (its own autofocus wins), and goes back to where it was when it closes;
 * - Tab and Shift+Tab stay inside a modal dialog instead of walking on into the sidebar behind it.
 *
 * Popovers that behave like menus (the controls, downloads and archive cards) are `role="dialog"` too but not modal: they get
 * focus moved in and restored, and Tab is left free.
 */

const DIALOGS = '[role="dialog"], [role="alertdialog"]';
const NON_MODAL = ".controls-pop, .dl-pop, .downloads, .se-sub, .approval-card";
const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), [contenteditable="true"]';

interface Watched {
  /** What had focus when the dialog opened. */
  from: Element | null;
}

const open = new Map<HTMLElement, Watched>();

const visible = (el: HTMLElement) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
const focusables = (root: HTMLElement) => [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(visible);

/** The newest dialog that is modal and still on screen: the one Tab belongs to. */
function topModal(): HTMLElement | undefined {
  return [...open.keys()].reverse().find((d) => d.isConnected && d.getAttribute("aria-modal") === "true" && visible(d));
}

function adopt(dialog: HTMLElement) {
  if (open.has(dialog)) return;
  open.set(dialog, { from: document.activeElement });
  if (!dialog.matches(NON_MODAL) && !dialog.hasAttribute("aria-modal")) dialog.setAttribute("aria-modal", "true");
  // After its own content has mounted and any autofocus has run.
  requestAnimationFrame(() => {
    if (!dialog.isConnected || dialog.contains(document.activeElement)) return;
    const first = dialog.querySelector<HTMLElement>("[autofocus]") ?? focusables(dialog)[0];
    if (first) first.focus({ preventScroll: true });
    else {
      if (!dialog.hasAttribute("tabindex")) dialog.tabIndex = -1;
      dialog.focus({ preventScroll: true });
    }
  });
}

function release() {
  for (const [dialog, w] of open) {
    if (dialog.isConnected) continue;
    open.delete(dialog);
    // Closed: focus goes back to what opened it, unless the page already put it somewhere useful.
    const active = document.activeElement;
    const lost = !active || active === document.body || active === document.documentElement;
    if (lost && w.from instanceof HTMLElement && w.from.isConnected && visible(w.from)) w.from.focus({ preventScroll: true });
  }
}

export function installDialogAccess() {
  const scan = (root: ParentNode) => root.querySelectorAll<HTMLElement>(DIALOGS).forEach(adopt);
  new MutationObserver((records) => {
    for (const r of records)
      for (const n of r.addedNodes)
        if (n instanceof HTMLElement) {
          if (n.matches(DIALOGS)) adopt(n);
          scan(n);
        }
    release();
  }).observe(document.body, { childList: true, subtree: true });
  scan(document);
  document.addEventListener(
    "keydown",
    (e) => {
      if (e.key !== "Tab" || e.ctrlKey || e.altKey || e.metaKey || e.defaultPrevented) return;
      const dialog = topModal();
      if (!dialog) return;
      const items = focusables(dialog);
      if (!items.length) {
        e.preventDefault();
        return;
      }
      const first = items[0]!;
      const last = items[items.length - 1]!;
      const active = document.activeElement;
      if (!dialog.contains(active)) {
        e.preventDefault();
        (e.shiftKey ? last : first).focus();
      } else if (e.shiftKey && (active === first || active === dialog)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    },
    true,
  );
}
