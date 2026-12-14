import Foundation

/// Favorites shown in every Space (the desktop's "Show in All Spaces"): one page per profile. A Space on the same profile
/// as the favorite's own shows the very same tab (so the same page); one with its own profile, or looking at another
/// Space's own-profile favorite, gets a tab of its own, "<id>~<space>", that only exists on this device.
public enum EverywhereFavorites {
    /// Sorts them before the Space's own favorites, in their own order.
    static let lead = -1e12

    /// The tab a page or a row is of: itself, or the favorite it is another profile's page of.
    public static func primaryId(_ id: String) -> String {
        id.firstIndex(of: "~").map { String(id[..<$0]) } ?? id
    }

    /// A Space's tabs, with the favorites of the other Spaces that are in all of them.
    public static func tabs(in spaceId: String, all: [SyncedTab], spaces: [SyncedSpace]) -> [SyncedTab] {
        let own = all.filter { $0.spaceId == spaceId }
        let shared = all.filter { $0.isEverywhere && $0.spaceId != spaceId }
        guard !shared.isEmpty, let here = spaces.first(where: { $0.id == spaceId }) else { return own }
        func profile(_ s: SyncedSpace) -> String { s.ownProfile == true ? s.id : "" }
        return own + shared.compactMap { tab -> SyncedTab? in
            guard let home = spaces.first(where: { $0.id == tab.spaceId }) else { return nil }
            var t = tab
            t.foreign = true
            t.order = lead + tab.order
            if profile(home) != profile(here) {
                t = copy(t, in: spaceId)
            }
            return t
        }
    }

    /// The page of `tab` for a Space on another profile.
    static func copy(_ tab: SyncedTab, in spaceId: String) -> SyncedTab {
        var t = tab
        t.id = "\(tab.id)~\(spaceId)"
        t.spaceId = spaceId
        if let home = tab.pinnedURL { t.content = .web(url: home) }
        return t
    }
}
