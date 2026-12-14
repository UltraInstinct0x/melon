import Foundation

/// Reordering a synced Space's sidebar by hand. A row moves within its own group (Favorites, one container of the Pinned
/// section, or Today), and only what has to change gets a new `order`: a value between its new neighbours, as the desktop
/// numbers its own moves (`CloudSync.orders`). `order` is only compared inside a group, so the others are left alone.
public enum SidebarMove {
    /// The rows that are ordered among themselves.
    public enum Group: Hashable, Sendable {
        case favorites
        /// The Pinned section's top level (nil), or one of its folders.
        case pinned(folderId: String?)
        case today
    }

    /// A record that gets a new `order`: a tab (`tabs/` or `tooltabs/`) or a folder.
    public struct Change: Equatable, Sendable {
        public var isFolder: Bool
        public var id: String
        public var order: Double

        public init(isFolder: Bool, id: String, order: Double) {
            self.isFolder = isFolder
            self.id = id
            self.order = order
        }
    }

    private struct Key {
        var isFolder: Bool
        var id: String
        var old: Double
        /// nil: this one moved, so it needs a new value.
        var agreed: Double?
    }

    /// The writes that put row `moving` just before (or after) row `target`. `rows` are one group's rows as shown
    /// (`SpaceSidebar.rows(in:)`). Empty when either row isn't in the group or nothing would move.
    public static func changes(rows: [SpaceSidebar.Row], moving: String, target: String, after: Bool) -> [Change] {
        guard moving != target, let from = rows.firstIndex(where: { $0.id == moving }) else { return [] }
        var list = rows
        let row = list.remove(at: from)
        guard let at = list.firstIndex(where: { $0.id == target }) else { return [] }
        list.insert(row, at: after ? at + 1 : at)
        guard list.map(\.id) != rows.map(\.id) else { return [] }

        var keys: [Key] = []
        for r in list {
            let moved = r.id == moving
            var own: [Key]
            switch r {
            case .tab(let t): own = [Key(isFolder: false, id: t.id, old: t.order, agreed: t.order)]
            case .folder(let f, _): own = [Key(isFolder: true, id: f.id, old: f.order, agreed: f.order)]
            case .split(_, let leaves):
                // A split sits where its first view does; moved, all its views go together.
                let views = leaves.sorted { $0.order < $1.order }.map { Key(isFolder: false, id: $0.id, old: $0.order, agreed: $0.order) }
                own = moved ? views : Array(views.prefix(1))
            }
            if moved { for i in own.indices { own[i].agreed = nil } }
            keys += own
        }
        return zip(keys, spread(keys.map(\.agreed))).compactMap { key, value in
            value == key.old ? nil : Change(isFolder: key.isFolder, id: key.id, order: value)
        }
    }

    /// Strictly increasing values for a list: the longest run of `agreed` values that is already in order stays, the rest
    /// are spread evenly into the gaps. Numbered afresh (1, 2, 3…) only when a gap has run out of precision.
    static func spread(_ agreed: [Double?]) -> [Double] {
        var tails: [Int] = [], previous = [Int](repeating: -1, count: agreed.count)
        for i in agreed.indices {
            guard let v = agreed[i] else { continue }
            var lo = 0, hi = tails.count
            while lo < hi { let m = (lo + hi) / 2; if agreed[tails[m]]! < v { lo = m + 1 } else { hi = m } }
            if lo > 0 { previous[i] = tails[lo - 1] }
            if lo == tails.count { tails.append(i) } else { tails[lo] = i }
        }
        var keep = Set<Int>()
        var cur = tails.last ?? -1
        while cur >= 0 { keep.insert(cur); cur = previous[cur] }

        var out = [Double](repeating: 0, count: agreed.count)
        var i = 0
        var last: Double?
        while i < agreed.count {
            if keep.contains(i) { out[i] = agreed[i]!; last = out[i]; i += 1; continue }
            var j = i
            while j < agreed.count, !keep.contains(j) { j += 1 }
            let next = j < agreed.count ? agreed[j] : nil
            let n = Double(j - i + 1)
            let lo = last ?? (next.map { $0 - n } ?? 0)
            let hi = next ?? lo + n
            for (k, index) in (i..<j).enumerated() { out[index] = lo + (hi - lo) * Double(k + 1) / n }
            last = out[j - 1]
            i = j
        }
        if out.indices.dropFirst().contains(where: { !(out[$0 - 1] < out[$0]) }) {
            return out.indices.map { Double($0 + 1) }
        }
        return out
    }
}

extension SpaceSidebar {
    /// One group's rows in shown order (empty when the folder isn't in the Pinned section).
    public func rows(in group: SidebarMove.Group) -> [Row] {
        switch group {
        case .favorites: return favorites.filter { $0.foreign != true }.map { .tab($0) }
        case .today: return tabs
        case .pinned(nil): return pinned
        case .pinned(let folderId?):
            func find(_ rows: [Row]) -> [Row]? {
                for case .folder(let f, let children) in rows {
                    if f.id == folderId { return children }
                    if let found = find(children) { return found }
                }
                return nil
            }
            return find(pinned) ?? []
        }
    }
}
