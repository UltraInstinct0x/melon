/**
 * Favorites shown in every Space (macOS Browser/EverywhereFavorites.swift).
 *
 * One favorite, one page per Chrome profile: Spaces on the same profile show the very same page (its scroll, what was typed
 * in it), a Space on another profile has its own page with that profile's cookies. The tab the person marked is the
 * primary (it is what syncs); the page of every other profile is a mirror of it, local to this window and made the first
 * time a Space of that profile is shown. An instance moves to whichever Space of its profile is on screen, so everything
 * that works per Space treats it as one of that Space's tabs.
 */
import { leaves, removing, type PaneNode } from "./panes.js";
import type { Tab, TabsState } from "./tabs.js";

/** The Space a tab's sync record is filed under: a favorite of every Space moves around on screen, its record doesn't. */
export const recordSpace = (t: Tab) => (t.everywhere ? (t.filed ?? t.space) : t.space);

const groupKey = (t: Tab) => t.mirrorOf ?? t.id;

const leave = (t: Tab): Tab => {
  const { everywhere: _e, mirrorOf: _m, sharedProfile: _p, filed: _f, ...rest } = t;
  return rest;
};

/** The id a mirror of `primary` for `profile` has: the same one each time, so its saved page finds it again. */
const mirrorId = (primary: string, profile: string) => `${primary}~${profile}`;

/**
 * The tabs as they should be with `state.space` on screen. `profiles` is each known Space's Chrome profile. `removed` is a
 * Space being deleted; one merely missing may not have arrived yet (sync), so its favorites wait.
 */
export function arrangeEverywhere(state: TabsState, profiles: Readonly<Record<string, string>>, removed?: string): TabsState {
  if (!state.tabs.some((t) => t.everywhere || t.mirrorOf)) return state;
  const known = Object.keys(profiles).filter((s) => s !== removed).sort();
  const profileOf = (space: string) => (known.includes(space) ? profiles[space] : undefined);
  const spaceOn = (profile: string | undefined) => known.find((s) => profiles[s] === profile);
  let tabs = [...state.tabs];
  const active = { ...state.active };

  // Taken out of the Favorites (or "only in this Space"): the instance it was done to stays, as an ordinary tab of its
  // Space; the others go.
  for (const primary of tabs.filter((t) => t.everywhere && !t.mirrorOf)) {
    const members = tabs.filter((t) => groupKey(t) === primary.id);
    const kept = members.find((t) => !t.favorite || !t.everywhere);
    if (!kept) continue;
    tabs = tabs.flatMap((t) => (t === kept ? [leave(t)] : members.includes(t) ? [] : [t]));
  }
  const alive = new Set(tabs.filter((t) => t.everywhere && !t.mirrorOf).map((t) => t.id));
  tabs = tabs.filter((t) => !t.mirrorOf || alive.has(t.mirrorOf));

  if (known.length) {
    const moved = new Set<string>();
    const move = (t: Tab, space: string): Tab => {
      if (t.space === space) return t;
      moved.add(t.id);
      return { ...t, space };
    };
    const waiting = new Set<string>();
    tabs = tabs.map((t) => {
      if (!t.everywhere || t.mirrorOf) return t;
      let filed = t.filed;
      if (filed === undefined || filed === removed) filed = profileOf(t.space) !== undefined ? t.space : (spaceOn(t.sharedProfile) ?? known[0]!);
      const profile = profileOf(filed);
      if (profile === undefined) {
        waiting.add(t.id);
        return { ...t, filed };
      }
      const next = { ...t, filed, sharedProfile: profile };
      return profileOf(next.space) === profile ? next : move(next, filed);
    });
    // A mirror lives in a Space of its own profile; with none left (or the primary now on that profile) it goes.
    const primaryProfile = new Map(tabs.filter((t) => t.everywhere && !t.mirrorOf).map((t) => [t.id, t.sharedProfile]));
    const seen = new Set<string>();
    tabs = tabs.flatMap((t) => {
      if (!t.mirrorOf) return [t];
      const key = `${t.mirrorOf}|${t.sharedProfile}`;
      if (t.sharedProfile === primaryProfile.get(t.mirrorOf) || seen.has(key)) return [];
      seen.add(key);
      if (profileOf(t.space) === t.sharedProfile) return [t];
      const space = spaceOn(t.sharedProfile);
      return space === undefined ? [] : [move(t, space)];
    });
    // The Space on screen shows its profile's instance of each, made now if this profile has none yet.
    const space = state.space;
    const profile = profileOf(space);
    if (profile !== undefined) {
      for (const primary of tabs.filter((t) => t.everywhere && !t.mirrorOf && !waiting.has(t.id))) {
        let instance = tabs.find((t) => groupKey(t) === primary.id && t.sharedProfile === profile);
        if (instance) {
          const next = move(instance, space);
          tabs = tabs.map((t) => (t === instance ? next : t));
          instance = next;
        } else {
          instance = {
            id: mirrorId(primary.id, profile),
            space,
            url: primary.home ?? primary.url,
            title: primary.title,
            icon: primary.icon,
            name: primary.name,
            home: primary.home,
            hideHeader: primary.hideHeader,
            favorite: true,
            everywhere: true,
            mirrorOf: primary.id,
            sharedProfile: profile,
            asleep: true,
          };
          const at = tabs.findIndex((t) => t.id === primary.id);
          tabs = [...tabs.slice(0, at + 1), instance, ...tabs.slice(at + 1)];
        }
        // The favorite that was in front stays in front, as this profile's page of it.
        const was = state.tabs.find((t) => t.id === active[space]);
        if (was && groupKey(was) === primary.id) active[space] = instance.id;
      }
    }
    // Split partners stay where they are.
    if (moved.size) {
      const splits = state.splits.flatMap((s): PaneNode[] => {
        let rest: PaneNode | undefined = s;
        for (const id of leaves(s)) if (moved.has(id) && rest) rest = removing(rest, id);
        return rest && !("tab" in rest) ? [rest] : [];
      });
      state = { ...state, splits };
    }
  }
  const here = new Set(tabs.map((t) => t.id));
  for (const [space, id] of Object.entries(active)) if (!here.has(id)) delete active[space];
  if (tabs.length === state.tabs.length && tabs.every((t, i) => sameTab(t, state.tabs[i]!)) && sameActive(active, state.active)) return state;
  return { ...state, tabs, active };
}

const sameTab = (a: Tab, b: Tab) => a === b || (Object.keys({ ...a, ...b }) as (keyof Tab)[]).every((k) => a[k] === b[k]);
const sameActive = (a: Readonly<Record<string, string>>, b: Readonly<Record<string, string>>) =>
  Object.keys(a).length === Object.keys(b).length && Object.entries(a).every(([k, v]) => b[k] === v);

/** "Show in All Spaces" (`on`), or back to a Favorite of the Space it is in. */
export function setEverywhere(state: TabsState, id: string, on: boolean): TabsState {
  const tab = state.tabs.find((t) => t.id === id);
  if (!tab || !!tab.everywhere === on || (on && tab.url.startsWith("melon:"))) return state;
  const next: Tab = on
    ? { ...tab, favorite: true, everywhere: true, filed: tab.space, pinned: undefined, folder: undefined, home: tab.home ?? tab.url }
    : { ...tab, everywhere: undefined };
  return {
    ...state,
    tabs: state.tabs.map((t) => (t === tab ? next : t)),
    splits: on
      ? state.splits.flatMap((s): PaneNode[] => {
          const rest = leaves(s).includes(id) ? removing(s, id) : s;
          return rest && !("tab" in rest) ? [rest] : [];
        })
      : state.splits,
  };
}

/** Name and pinned page are the favorite's, not one page's. */
export function shareDefinition(state: TabsState, id: string): TabsState {
  const from = state.tabs.find((t) => t.id === id);
  if (!from?.everywhere) return state;
  const key = groupKey(from);
  return {
    ...state,
    tabs: state.tabs.map((t) => (t !== from && groupKey(t) === key ? { ...t, name: from.name, home: from.home, hideHeader: from.hideHeader } : t)),
  };
}

/** A Space's Favorites as its grid shows them: those of every Space first, in their primaries' order, then its own. */
export function favoritesOf(state: TabsState, space = state.space): Tab[] {
  const rank = new Map(state.tabs.map((t, i) => [t.id, i]));
  const here = state.tabs.filter((t) => t.space === space && t.favorite);
  const shared = here.filter((t) => t.everywhere).sort((a, b) => (rank.get(groupKey(a)) ?? 0) - (rank.get(groupKey(b)) ?? 0));
  return [...shared, ...here.filter((t) => !t.everywhere)];
}
