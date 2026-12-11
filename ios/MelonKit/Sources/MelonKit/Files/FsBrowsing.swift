import Foundation

/// Moving around the Space computer's files by path. A folder is named as listings name it: "" for the Space's own,
/// relative below it, absolute (or a Windows drive path) outside it.
public enum FsPaths {
    public static func isDriveRoot(_ p: String) -> Bool { p.range(of: "^[A-Za-z]:/?$", options: .regularExpression) != nil }

    /// A listing's name for a folder, as the browser holds it (the Space's own folder is "", not ".").
    public static func folder(_ path: String) -> String { path == "." ? "" : path }

    /// The folder above `dir`; nil at the top of the disk, and for the Space's own folder, whose parent only its
    /// computer knows (`fs.resolve` "..").
    public static func parent(of dir: String) -> String? {
        let d = folder(dir)
        if d.isEmpty || d == "/" || d == "~" || isDriveRoot(d) { return nil }
        guard let slash = d.lastIndex(of: "/") else { return "" }
        if slash == d.startIndex { return "/" }
        let up = String(d[..<slash])
        return isDriveRoot(up) ? up + "/" : up
    }

    /// Whether there is anything above `dir`.
    public static func hasParent(_ dir: String) -> Bool { !(dir == "/" || dir == "~" || isDriveRoot(dir)) }

    /// What a typed destination asks for from the folder `dir`: an absolute or `~` path as it is, anything else below
    /// (or with "..", above) that folder. Quotes around a pasted path are taken off. Nil when nothing was typed.
    public static func resolve(_ typed: String, from dir: String) -> String? {
        var t = typed.trimmingCharacters(in: .whitespacesAndNewlines)
        if t.count >= 2, let q = t.first, q == "\"" || q == "'" || q == "\u{2018}" || q == "\u{201C}", t.last == (q == "\u{2018}" ? "\u{2019}" : q == "\u{201C}" ? "\u{201D}" : q) {
            t = String(t.dropFirst().dropLast())
        }
        if t.range(of: "^[A-Za-z]:", options: .regularExpression) != nil { t = t.replacingOccurrences(of: "\\", with: "/") }
        if t.isEmpty { return nil }
        if t.count == 2, t.hasSuffix(":") { t += "/" }
        let absolute = t.hasPrefix("/") || t == "~" || t.hasPrefix("~/") || t.range(of: "^[A-Za-z]:/", options: .regularExpression) != nil
        let base = folder(dir)
        let joined = absolute || base.isEmpty ? t : (base.hasSuffix("/") ? base + t : "\(base)/\(t)")
        let head = joined.range(of: "^(/|~/?|[A-Za-z]:/)", options: .regularExpression).map { String(joined[$0]) } ?? ""
        var out: [Substring] = []
        for part in joined.dropFirst(head.count).split(separator: "/") where part != "." {
            // ".." above where a relative path starts stays, for the computer to follow.
            if part == "..", let last = out.last, last != ".." { out.removeLast() }
            else if part != ".." || head.isEmpty || head.hasPrefix("~") { out.append(part) }
        }
        let rest = out.joined(separator: "/")
        if head.hasPrefix("~") { return rest.isEmpty ? "~" : "~/\(rest)" }
        return head + rest
    }
}

/// What `search.find` has so far.
public struct FsSearchState: Decodable, Sendable {
    public struct Hit: Decodable, Hashable, Sendable {
        public var path: String
        public var kind: String // "file" | "dir"
    }
    public var hits: [Hit]
    public var total: Int
    public var scanned: Int
    public var done: Bool
    public var truncated: Bool
    public var error: String?

    /// A search that couldn't run.
    public init(failed message: String) {
        hits = []
        total = 0
        scanned = 0
        done = true
        truncated = false
        error = message
    }
}

public extension RemoteSession {
    /// Where a path leads, named as listings name it; nil when there is nothing there.
    func fsResolve(spaceId: String, path: String) async throws -> (path: String, isDirectory: Bool)? {
        let r = try await call("fs.resolve", ["spaceId": .string(spaceId), "path": .string(path)])
        guard let to = r["path"]?.string else { return nil }
        return (FsPaths.folder(to), r["kind"]?.string == "dir")
    }

    /// Names below `dir` matching `query`, while the computer is still looking: ask again with the same `id` until
    /// `done`.
    func searchFind(spaceId: String, dir: String, query: String, id: String, limit: Int = 200) async throws -> FsSearchState {
        try await call("search.find", ["spaceId": .string(spaceId), "dir": .string(dir.isEmpty ? "." : dir),
                                       "query": .string(query), "id": .string(id), "limit": .number(Double(limit))]).decode(FsSearchState.self)
    }

    func searchStop(spaceId: String, id: String) async {
        _ = try? await call("search.find", ["spaceId": .string(spaceId), "dir": ".", "query": "", "id": .string(id), "cancel": true])
    }
}
