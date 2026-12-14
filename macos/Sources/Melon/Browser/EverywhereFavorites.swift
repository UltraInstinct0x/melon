import Foundation

/// Favorites shown in every Space.
///
/// One favorite, one page per Chrome profile: Spaces on the same profile show the very same page (its scroll, what was
/// typed in it), a Space on another profile has its own page with that profile's cookies. The tab the person marked is
/// the *primary* (it is what syncs); the page of every other profile is a *mirror* of it, local to this window and made
/// the first time a Space of that profile is shown. An instance moves to whichever Space of its profile is on screen, so
/// everything that works per Space (the grid, selection, splits, ⌃Tab) treats it as one of that Space's tabs.
enum EverywhereFavorites {
    /// The tabs as they should be with `space` on screen. `profile` is a Space's Chrome profile; `known` are the Spaces
    /// that exist (empty while they aren't loaded: then nothing is moved or made, profiles aren't known either).
    /// `removed`: a Space being deleted. One merely not in `known` may not have arrived yet (sync): its favorites wait.
    static func arrange(_ tabs: [TabInfo], space: String?, known: Set<String>, profile: (String) -> String,
                        removed: Set<String> = []) -> [TabInfo] {
        guard tabs.contains(where: { $0.everywhere || $0.mirrorOf != nil }) else { return tabs }
        var out = tabs
        var dropped: Set<UUID> = []
        let primaries = out.filter { $0.everywhere && $0.mirrorOf == nil }.map(\.id)
        // Taken out of the Favorites (or "only in this Space"): the instance it was done to stays, as an ordinary tab of
        // its Space; the others go.
        for key in primaries {
            let members = out.indices.filter { out[$0].id == key || out[$0].mirrorOf == key }
            guard let kept = members.first(where: { !out[$0].pinned || !out[$0].everywhere }) else { continue }
            out[kept].leaveEverywhere()
            for i in members where i != kept { dropped.insert(out[i].id) }
        }
        out.removeAll { dropped.contains($0.id) }
        let alive = Set(out.filter { $0.everywhere && $0.mirrorOf == nil }.map(\.id))
        out.removeAll { t in t.mirrorOf.map { !alive.contains($0) } ?? false }
        guard !known.isEmpty else { return out }
        let ordered = known.sorted()
        func aSpace(on p: String) -> String? { ordered.first { profile($0) == p } }
        // A Space that was deleted takes no favorite with it.
        var waiting: Set<UUID> = []
        for i in out.indices where out[i].everywhere && out[i].mirrorOf == nil {
            if out[i].homeSpaceId == nil || removed.contains(out[i].homeSpaceId!) {
                out[i].homeSpaceId = out[i].spaceId.flatMap { known.contains($0) ? $0 : nil }
                    ?? out[i].sharedProfile.flatMap(aSpace) ?? ordered.first
            }
            guard let home = out[i].homeSpaceId, known.contains(home) else { waiting.insert(out[i].id); continue }
            out[i].sharedProfile = profile(home)
            if !(out[i].spaceId.map { known.contains($0) && profile($0) == out[i].sharedProfile } ?? false) {
                out[i].move(to: home)
            }
        }
        // A mirror lives in a Space of its own profile; with none left (or the primary now on that profile) it goes.
        let primaryProfile = Dictionary(out.filter { $0.everywhere && $0.mirrorOf == nil }.map { ($0.id, $0.sharedProfile) },
                                        uniquingKeysWith: { a, _ in a })
        var seen: Set<String> = []
        var stale: Set<UUID> = []
        for i in out.indices {
            guard let key = out[i].mirrorOf, let p = out[i].sharedProfile else { continue }
            if p == primaryProfile[key] ?? nil || !seen.insert("\(key)|\(p)").inserted { stale.insert(out[i].id); continue }
            if !(out[i].spaceId.map { known.contains($0) && profile($0) == p } ?? false) {
                guard let s = aSpace(on: p) else { stale.insert(out[i].id); continue }
                out[i].move(to: s)
            }
        }
        out.removeAll { stale.contains($0.id) }
        // The Space on screen shows its profile's instance of each, made now if this profile has none yet.
        guard let space, known.contains(space) else { return out }
        let p = profile(space)
        for key in out.filter({ $0.everywhere && $0.mirrorOf == nil && !waiting.contains($0.id) }).map(\.id) {
            if let i = out.firstIndex(where: { ($0.id == key || $0.mirrorOf == key) && $0.sharedProfile == p }) {
                out[i].move(to: space)
            } else if let i = out.firstIndex(where: { $0.id == key }) {
                out.insert(mirror(of: out[i], space: space, profile: p), at: i + 1)
            }
        }
        return out
    }

    /// A new page of the favorite `primary` for another profile: asleep, on its pinned page.
    static func mirror(of primary: TabInfo, space: String, profile: String) -> TabInfo {
        var t = TabInfo(id: UUID())
        t.spaceId = space; t.sharedProfile = profile; t.mirrorOf = primary.id
        t.pinned = true; t.everywhere = true
        t.url = primary.pinnedURL ?? primary.url
        t.title = primary.pinnedTitle ?? primary.title
        t.faviconURL = primary.faviconURL; t.faviconCandidates = primary.faviconCandidates
        t.copyDefinition(from: primary)
        return t
    }

    /// The grid's order: the favorites of every Space first, in the order of their primaries, then the Space's own.
    static func gridOrder(_ favorites: [TabInfo], in all: [TabInfo]) -> [UUID] {
        let rank = Dictionary(all.enumerated().map { ($1.id, $0) }, uniquingKeysWith: { a, _ in a })
        let shared = favorites.filter(\.everywhere).sorted { (rank[$0.mirrorOf ?? $0.id] ?? 0) < (rank[$1.mirrorOf ?? $1.id] ?? 0) }
        return (shared + favorites.filter { !$0.everywhere }).map(\.id)
    }
}

extension TabInfo {
    /// The Space its sync record is filed under: a favorite of every Space moves around on screen, its record doesn't.
    var recordSpaceId: String? { everywhere ? homeSpaceId ?? spaceId : spaceId }

    /// What every page of one favorite has in common.
    mutating func copyDefinition(from t: TabInfo) {
        customTitle = t.customTitle
        pinnedURL = t.pinnedURL; pinnedTitle = t.pinnedTitle
        hideHeader = t.hideHeader
    }

    fileprivate mutating func leaveEverywhere() {
        everywhere = false; mirrorOf = nil; sharedProfile = nil; homeSpaceId = nil
    }

    fileprivate mutating func move(to space: String?) {
        guard let space, spaceId != space else { return }
        spaceId = space
        splitId = nil      // its split partners stay where they are
    }
}
