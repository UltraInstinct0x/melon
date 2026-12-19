import Foundation
import Observation
import MelonKit

/// What the drawer, the browser and the tools need from the synced Spaces. The live implementation reads MelonKit's
/// stores; the demo one feeds SwiftUI previews and the debug `MELON_DEMO=1` launch (MelonKit's setters are internal).
@MainActor
protocol SpaceDirectory: AnyObject {
    var spaces: [SyncedSpace] { get }
    var syncStatus: SyncStatus { get }
    func tabs(in spaceId: String) -> [SyncedTab]
    func folders(in spaceId: String) -> [SyncedFolder]
    func split(of tab: SyncedTab) -> SplitLayout?
    func leaves(of split: SplitLayout) -> [SyncedTab]
    func ownerName(of space: SyncedSpace) -> String?
    /// Where the Space's tools run: its remote server (by name when known) or its owner computer.
    func place(of space: SyncedSpace) -> SpacePlace
    func tab(id: String) -> SyncedTab?

    /// `listPinned`: into the Space's Pinned section instead of Today.
    func openWebTab(spaceId: String, url: String, title: String, listPinned: Bool) -> SyncedTab?
    /// Rows moved by hand in a Space's sidebar (`SidebarMove.changes`).
    func reorder(spaceId: String, _ changes: [SidebarMove.Change])
    func updateWebTab(id: String, url: String, title: String)
    /// A tool tab opened on the phone in a synced Space, synced like any device's tab (nil: keep it on the phone).
    func openToolTab(spaceId: String, kind: ToolKind, sid: String?, runId: String?, title: String) -> SyncedTab?
    func closeTab(id: String)
    /// "Show in All Spaces" on a web tab.
    func setEverywhere(id: String, _ on: Bool)
    /// Pin / Favorite / unpin a web tab.
    func setPlacement(id: String, _ placement: SidebarPlacement)
    func refresh() async
    /// "Available on all my devices" (docs/ACCOUNT-ACCESS.md), written into the Space's encrypted record.
    func setAvailableOnAllDevices(spaceId: String, _ on: Bool)

    func status(for spaceId: String) -> EnvironmentStatus
    /// How the live session of the Space's server runs (its route and latency), when connected.
    func linkRoutes(for spaceId: String) -> LinkRoutes?
    func session(for spaceId: String) async throws -> RemoteSession
    func reconnectAll() async
}

extension SpaceDirectory {
    func space(id: String) -> SyncedSpace? { spaces.first { $0.id == id } }
    func openWebTab(spaceId: String, url: String, title: String) -> SyncedTab? {
        openWebTab(spaceId: spaceId, url: url, title: title, listPinned: false)
    }
    /// The place of a Space by id ("your computer" when it isn't a synced Space).
    func place(ofSpace spaceId: String) -> SpacePlace { space(id: spaceId).map { place(of: $0) } ?? .computer(nil) }
}

/// The real thing: MelonKit's SyncedSpacesStore + EnvironmentHub. Reads go straight through, so SwiftUI observation
/// tracks the underlying @Observable stores.
@MainActor
final class LiveSpaceDirectory: SpaceDirectory {
    let services: MelonServices
    init(services: MelonServices) { self.services = services }

    var spaces: [SyncedSpace] { services.spaces.spaces.sorted { $0.order < $1.order } }
    var syncStatus: SyncStatus { services.spaces.status }
    func tabs(in spaceId: String) -> [SyncedTab] { services.spaces.tabs(in: spaceId) }
    func folders(in spaceId: String) -> [SyncedFolder] { services.spaces.folders(in: spaceId) }
    func split(of tab: SyncedTab) -> SplitLayout? { services.spaces.split(of: tab) }
    func leaves(of split: SplitLayout) -> [SyncedTab] { services.spaces.leaves(of: split) }
    func ownerName(of space: SyncedSpace) -> String? { services.spaces.ownerName(of: space) }
    func place(of space: SyncedSpace) -> SpacePlace { services.environments.place(of: space, ownerName: ownerName(of: space)) }
    func tab(id: String) -> SyncedTab? { services.spaces.tab(id: id) }

    func openWebTab(spaceId: String, url: String, title: String, listPinned: Bool) -> SyncedTab? {
        services.spaces.openWebTab(spaceId: spaceId, url: url, title: title, listPinned: listPinned)
    }
    func reorder(spaceId: String, _ changes: [SidebarMove.Change]) { services.spaces.reorder(spaceId: spaceId, changes) }
    func updateWebTab(id: String, url: String, title: String) { services.spaces.updateWebTab(id: id, url: url, title: title) }
    func openToolTab(spaceId: String, kind: ToolKind, sid: String?, runId: String?, title: String) -> SyncedTab? {
        services.spaces.openToolTab(spaceId: spaceId, kind: kind, sid: sid, runId: runId, title: title)
    }
    func closeTab(id: String) { services.spaces.closeTab(id: id) }
    func setEverywhere(id: String, _ on: Bool) { services.spaces.setEverywhere(id: id, on) }
    func setPlacement(id: String, _ placement: SidebarPlacement) { services.spaces.setPlacement(id: id, placement) }
    func refresh() async { await services.spaces.refresh() }
    func setAvailableOnAllDevices(spaceId: String, _ on: Bool) { services.spaces.setAvailableOnAllDevices(spaceId: spaceId, on) }

    func status(for spaceId: String) -> EnvironmentStatus { services.environments.status(for: spaceId) }
    func linkRoutes(for spaceId: String) -> LinkRoutes? { services.environments.spaceLinkRoutes[spaceId] }
    func session(for spaceId: String) async throws -> RemoteSession { try await services.environments.session(for: spaceId) }
    func reconnectAll() async { await services.environments.reconnectAll() }
}

/// Demo Spaces for previews and `MELON_DEMO=1`: a project Space with folders, a split group and every tool kind.
@Observable @MainActor
final class DemoSpaceDirectory: SpaceDirectory {
    var spaces: [SyncedSpace]
    var allTabs: [SyncedTab]
    var allFolders: [SyncedFolder]
    var splits: [String: SplitLayout]
    var statuses: [String: EnvironmentStatus] = [:]
    var syncStatus: SyncStatus = .upToDate(at: .now)
    @ObservationIgnored private lazy var demoSession = DemoSession()

    init() {
        spaces = [
            SyncedSpace(id: "melon", name: "Melon", icon: "🍉", accent: "B8676B", accent2: "D49A9C", background: "glass dark noise=0.00 see=0.45",
                        order: 1, ownerDeviceId: "mac", environment: .local),
            SyncedSpace(id: "web", name: "Research", icon: "book.closed", accent: "7FA6C2", background: "glass light noise=0.00 see=0.40",
                        order: 2, ownerDeviceId: "mac", environment: .local),
            SyncedSpace(id: "server", name: "Server", icon: "server.rack", accent: "7B76A8", background: "glass dark noise=0.00 see=0.45",
                        order: 3, ownerDeviceId: "mac", environment: .ssh, availableOnAllDevices: true,
                        serverId: "ms2_devbox", onRemoteServer: true),
            {
                // A folder on another of the account's Macs, hosted by that Mac's own Melon Server.
                var s = SyncedSpace(id: "studio", name: "Studio", icon: "🎛️", accent: "A88B62", background: "glass dark noise=0.00 see=0.45",
                                    order: 4, ownerDeviceId: "studio-mac", environment: .local, availableOnAllDevices: true,
                                    serverId: "ms2_studio", serverName: "Studio Mac")
                s.location = .device
                s.folderPath = "~/Projects/site"
                return s
            }(),
        ]
        allFolders = [
            SyncedFolder(id: "f1", spaceId: "melon", name: "Docs", order: 3),
            SyncedFolder(id: "f2", spaceId: "melon", name: "Specs", parentId: "f1", order: 1),
        ]
        func tool(_ id: String, _ kind: ToolKind, _ title: String, order: Double, pinned: Bool = false, folder: String? = nil, split: String? = nil, path: String? = nil) -> SyncedTab {
            SyncedTab(id: id, spaceId: "melon", content: .tool(kind: kind, sid: kind == .terminal ? "s-\(id)" : nil, runId: kind == .agents ? "r-\(id)" : nil, path: path),
                      title: title, listPinned: pinned, folderId: folder, splitId: split, order: order)
        }
        allTabs = [
            tool("t1", .agents, "Fix the tab strip", order: 0, pinned: true),
            tool("t2", .git, "Git", order: 1, pinned: true),
            tool("t9", .agents, "Speed up sidebar drag", order: 3),
            SyncedTab(id: "w1", spaceId: "melon", content: .web(url: "https://developer.apple.com/documentation/swiftui"), title: "SwiftUI | Apple Developer", order: 2),
            tool("t3", .terminal, "zsh — melon", order: 4, split: "sp1"),
            SyncedTab(id: "w2", spaceId: "melon", content: .web(url: "http://localhost:5173/"), title: "Vite App", splitId: "sp1", order: 5),
            tool("t4", .editor, "Facade.swift", order: 6, path: "ios/MelonKit/Sources/MelonKit/Facade.swift"),
            tool("t5", .files, "Files", order: 7),
            tool("t6", .notes, "Notes", order: 8),
            tool("t7", .activity, "Activity", order: 9),
            SyncedTab(id: "w3", spaceId: "melon", content: .web(url: "https://github.com/ybouane"), title: "GitHub", folderId: "f1", order: 1),
            SyncedTab(id: "w4", spaceId: "melon", content: .web(url: "https://www.swift.org/documentation/"), title: "Swift.org — Documentation", folderId: "f2", order: 2),
            SyncedTab(id: "w5", spaceId: "web", content: .web(url: "https://arxiv.org"), title: "arXiv", order: 1),
            SyncedTab(id: "w6", spaceId: "web", content: .web(url: "https://en.wikipedia.org/wiki/Watermelon"), title: "Watermelon — Wikipedia", order: 2),
        ]
        splits = ["sp1": SplitLayout(id: "sp1", spaceId: "melon", tree: .split(vertical: false, children: [.leaf(tabId: "t3"), .leaf(tabId: "w2")], fractions: [0.5, 0.5]))]
        #if DEBUG
        // `MELON_DEMO_LOOK=Name,icon,accent,accent2,glass+light+see=0.40` restyles the project Space (App Store screenshots
        // show a different Space in each). `+` stands for a space: launch values in the scripted tour can't contain one.
        if let look = ProcessInfo.processInfo.environment["MELON_DEMO_LOOK"]?.split(separator: ",").map(String.init),
           look.count == 5, let i = spaces.firstIndex(where: { $0.id == "melon" }) {
            spaces[i].name = look[0]; spaces[i].icon = look[1]
            spaces[i].accent = look[2]; spaces[i].accent2 = look[3]
            spaces[i].background = look[4].replacingOccurrences(of: "+", with: " ")
        }
        #endif
        #if DEBUG
        // `MELON_DEMO_PAGE=w1,https://example.com,Page+title` points a demo web tab at another page.
        if let page = ProcessInfo.processInfo.environment["MELON_DEMO_PAGE"]?.split(separator: ",").map(String.init),
           page.count == 3, let i = allTabs.firstIndex(where: { $0.id == page[0] }) {
            allTabs[i].content = .web(url: page[1]); allTabs[i].title = page[2].replacingOccurrences(of: "+", with: " ")
        }
        #endif
        #if DEBUG
        // `MELON_DEMO_MANY=1`: a dozen more Spaces and dozens of tabs, to try the sidebar with a crowded account.
        if ProcessInfo.processInfo.environment["MELON_DEMO_MANY"] == "1" {
            let looks = ["glass dark noise=0.00 see=0.45", "glass light noise=0.00 see=0.40", "flat dark noise=0.20 see=0.50"]
            let icons = ["🌸", "🐙", "🦙", "🎨", "📦", "🔭", "🧪", "🛠️", "📚", "🚀", "🎬", "🧭"]
            let hues = ["C26D5C", "5C9DC2", "7BA65C", "A65CA0", "C2A25C", "5CC2B0"]
            for (i, icon) in icons.enumerated() {
                spaces.append(SyncedSpace(id: "x\(i)", name: "Space \(i + 5)", icon: icon, accent: hues[i % hues.count], background: looks[i % looks.count],
                                          order: Double(10 + i), ownerDeviceId: "mac", environment: .local))
                statuses["x\(i)"] = .connected(route: .direct)
            }
            for i in 0..<40 {
                allTabs.append(SyncedTab(id: "m\(i)", spaceId: "melon", content: .web(url: "https://example.com/page/\(i)"),
                                         title: "Long tab title number \(i) about nothing in particular", order: Double(100 + i)))
            }
        }
        #endif
        // The remote Space ("server") has no status yet: available on all devices, not connected before its first open.
        statuses = ["melon": .connected(route: .direct), "web": .connected(route: .tunnel)]
    }

    func tabs(in spaceId: String) -> [SyncedTab] {
        EverywhereFavorites.tabs(in: spaceId, all: allTabs, spaces: spaces).sorted { $0.order < $1.order }
    }
    func folders(in spaceId: String) -> [SyncedFolder] { allFolders.filter { $0.spaceId == spaceId }.sorted { $0.order < $1.order } }
    func split(of tab: SyncedTab) -> SplitLayout? { tab.splitId.flatMap { splits[$0] } }
    func leaves(of split: SplitLayout) -> [SyncedTab] { split.tree.leaves.compactMap { id in allTabs.first { $0.id == id } } }
    func ownerName(of space: SyncedSpace) -> String? { space.ownerDeviceId == "studio-mac" ? "Studio Mac" : "MacBook Pro" }
    func place(of space: SyncedSpace) -> SpacePlace {
        SpacePlace.of(space, ownerName: ownerName(of: space), serverName: space.serverId == "ms2_devbox" ? "devbox" : nil)
    }
    func tab(id: String) -> SyncedTab? {
        let primary = EverywhereFavorites.primaryId(id)
        guard let tab = allTabs.first(where: { $0.id == primary }) else { return nil }
        guard primary != id else { return tab }
        var copy = tab
        copy.id = id; copy.spaceId = String(id.dropFirst(primary.count + 1))
        return copy
    }

    func openWebTab(spaceId: String, url: String, title: String, listPinned: Bool) -> SyncedTab? {
        let t = SyncedTab(id: UUID().uuidString, spaceId: spaceId, content: .web(url: url), title: title, listPinned: listPinned,
                          order: (allTabs.map(\.order).max() ?? 0) + 1)
        allTabs.append(t)
        return t
    }
    func reorder(spaceId: String, _ changes: [SidebarMove.Change]) {
        for c in changes {
            if c.isFolder { if let i = allFolders.firstIndex(where: { $0.id == c.id }) { allFolders[i].order = c.order } }
            else if let i = allTabs.firstIndex(where: { $0.id == c.id }) { allTabs[i].order = c.order }
        }
    }
    func updateWebTab(id: String, url: String, title: String) {
        guard let i = allTabs.firstIndex(where: { $0.id == id }) else { return }
        allTabs[i].content = .web(url: url); allTabs[i].title = title
    }
    func openToolTab(spaceId: String, kind: ToolKind, sid: String?, runId: String?, title: String) -> SyncedTab? {
        let t = SyncedTab(id: UUID().uuidString, spaceId: spaceId, content: .tool(kind: kind, sid: sid, runId: runId, path: nil),
                          title: title, order: (allTabs.map(\.order).max() ?? 0) + 1)
        allTabs.append(t)
        return t
    }
    func closeTab(id: String) { allTabs.removeAll { $0.id == EverywhereFavorites.primaryId(id) } }
    func setEverywhere(id: String, _ on: Bool) {
        guard let i = allTabs.firstIndex(where: { $0.id == EverywhereFavorites.primaryId(id) }) else { return }
        allTabs[i].everywhere = on
        if on { allTabs[i].pinned = true; allTabs[i].listPinned = false; allTabs[i].folderId = nil }
    }
    func setPlacement(id: String, _ placement: SidebarPlacement) {
        guard let i = allTabs.firstIndex(where: { $0.id == EverywhereFavorites.primaryId(id) }) else { return }
        allTabs[i].folderId = nil; allTabs[i].everywhere = false
        allTabs[i].order = (allTabs.map(\.order).max() ?? 0) + 1
        allTabs[i].pinned = placement == .favorite
        allTabs[i].listPinned = placement == .pinned
    }
    func refresh() async {}
    func setAvailableOnAllDevices(spaceId: String, _ on: Bool) {
        guard let i = spaces.firstIndex(where: { $0.id == spaceId }) else { return }
        spaces[i].availableOnAllDevices = on
    }

    func status(for spaceId: String) -> EnvironmentStatus { statuses[spaceId] ?? .notConnected }
    func linkRoutes(for spaceId: String) -> LinkRoutes? {
        switch spaceId {
        case "melon": DemoServers.link("ms2_demostudio")
        case "web": LinkRoutes(active: MelonKit.Route(kind: .tunnel, url: "wss://quiet-river-1234.trycloudflare.com", source: .lease), rttMs: 85)
        default: nil
        }
    }
    func session(for spaceId: String) async throws -> RemoteSession {
        switch status(for: spaceId) {
        case .offline(let why): throw MelonKitError.offline(why)
        case .keyChanged: throw MelonKitError.identityMismatch
        default: break
        }
        return demoSession
    }
    func reconnectAll() async {}
}
