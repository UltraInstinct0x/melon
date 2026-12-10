/**
 * Several sidebar tabs selected at once. Port of macos/Sources/Melon/Browser/SidebarSelection.swift: Ctrl-click adds or
 * takes away a row, Shift-click selects the run of rows from the anchor to the clicked one, a plain click goes back to one
 * tab (the one in front). The rows are `units`: a tab, or a split shown as one pill (all its tabs, selected together).
 *
 * Empty means "just the tab in front"; a selection that comes down to that row alone is emptied too, so the active row is
 * never painted twice (active and selected).
 */
export interface Selection {
  readonly ids: ReadonlySet<string>;
  /** Where a Shift-click range starts: the last Ctrl-clicked row. */
  readonly anchor?: string;
  /** What was selected before the anchor's range, which a Shift-click keeps. */
  readonly base: ReadonlySet<string>;
}

export const NO_SELECTION: Selection = { ids: new Set(), base: new Set() };

type Units = readonly (readonly string[])[];

const unitOf = (id: string, units: Units) => units.find((u) => u.includes(id));

/** Nothing, or the active tab's row alone, isn't a selection. */
function normalized(s: Selection, units: Units, active: string | undefined): Selection {
  const touched = units.filter((u) => u.some((id) => s.ids.has(id)));
  const alone = touched.length === 1 && active !== undefined && touched[0]!.includes(active);
  return !touched.length || alone ? { ids: new Set(), base: new Set(), anchor: s.anchor } : s;
}

/** A Ctrl-click ("toggle") or Shift-click ("range") on the row holding `id`. */
export function select(s: Selection, id: string, kind: "toggle" | "range", units: Units, active: string | undefined): Selection {
  const clicked = unitOf(id, units);
  if (!clicked) return NO_SELECTION;
  const implicit = (active === undefined ? undefined : unitOf(active, units)) ?? [];
  if (kind === "toggle") {
    const now = new Set(s.ids.size ? s.ids : implicit);
    let base: ReadonlySet<string>;
    if (clicked.every((t) => now.has(t))) {
      clicked.forEach((t) => now.delete(t));
      base = new Set(now);
    } else {
      base = new Set(now);
      clicked.forEach((t) => now.add(t));
    }
    return normalized({ ids: now, base, anchor: id }, units, active);
  }
  const anchored = s.ids.size && s.anchor !== undefined ? unitOf(s.anchor, units) : undefined;
  const from = anchored ?? (implicit.length ? implicit : clicked);
  const base = s.ids.size ? s.base : new Set<string>();
  const anchor = s.ids.size ? s.anchor : from[0];
  const i = units.findIndex((u) => u.includes(from[0]!));
  const j = units.indexOf(clicked);
  if (i < 0 || j < 0) return s;
  const ids = new Set([...base, ...units.slice(Math.min(i, j), Math.max(i, j) + 1).flat()]);
  return normalized({ ids, base, anchor }, units, active);
}

/** Forgets tabs that aren't rows any more (closed, moved away, into a closed folder or the Favorites). */
export function prune(s: Selection, units: Units, active: string | undefined): Selection {
  const shown = new Set(units.flat());
  if ([...s.ids, ...s.base].every((id) => shown.has(id))) return s;
  const keep = (set: ReadonlySet<string>) => new Set([...set].filter((id) => shown.has(id)));
  return normalized({ ids: keep(s.ids), base: keep(s.base), anchor: s.anchor && shown.has(s.anchor) ? s.anchor : undefined }, units, active);
}

/** The selected tabs in the order the sidebar shows them. */
export const selectedInOrder = (s: Selection, units: Units): string[] => units.flat().filter((id) => s.ids.has(id));
