import XCTest
@testable import Melon

/// Two Macs exchanging records over and over: the sidebar order converges after the first exchange and nothing is
/// rewritten after that (the Favorites kept reordering on their own).
@MainActor
final class SyncConvergenceTests: XCTestCase {
    @MainActor final class Device {
        let browser = BrowserModel()
        var base: [String: String] = [:]
        var seen: [String: CloudSync.SeenPage] = [:]
        let spaces: [String]
        /// An older Melon: one sequence for the whole sidebar (Pinned section, then Favorites and Today as the tab list has
        /// them), every value checked against it.
        var legacy = false
        init(spaces: [String], legacy: Bool = false) { self.spaces = spaces; self.legacy = legacy }

        func snapshot() -> [String: String] {
            let agreed = base.compactMapValues { CloudSync.object($0)?["order"] as? Double }
            var snap: [String: String] = [:]
            for sid in spaces {
                var recs = CloudSync.browserRecords(browser, space: sid, toolsSync: true, splitsSync: true, agreed: { agreed[$0] },
                                                    prior: { CloudSync.object(self.base[$0]) }, seen: &seen)
                if legacy {
                    var keys: [String] = [], listed = Set<UUID>()
                    func walk(_ parent: UUID?) {
                        for item in browser.pinnedChildren(of: parent, space: sid, pool: browser.tabs.filter { $0.spaceId == sid && !$0.pinned }) {
                            listed.insert(item.id)
                            switch item {
                            case .folder(let f): keys.append("folders/\(f.uuidString)"); walk(f)
                            case .tab(let t): keys.append("tabs/\(t.uuidString)")
                            }
                        }
                    }
                    walk(nil)
                    for t in browser.tabs where t.spaceId == sid && !listed.contains(t.id) { keys.append("tabs/\(t.id.uuidString)") }
                    let o = CloudSync.orders(keys, agreed: { agreed[$0] })
                    for (k, v) in recs { var d = CloudSync.object(v)!; d["order"] = o[k] ?? d["order"]; recs[k] = CloudSync.canonical(d) }
                }
                snap.merge(recs) { a, _ in a }
            }
            return snap
        }

        /// What a scan would queue: every record that differs from the agreed one (nil: a tombstone).
        func scan() -> [String: String?] {
            let snap = snapshot()
            var out: [String: String?] = [:]
            for (k, v) in snap where base[k] != v { out[k] = .some(v) }
            // Another device's tool tabs and splits aren't this Mac's to delete when it doesn't have them (`ownsWhenMissing`).
            for k in base.keys where snap[k] == nil && base[k] != nil && !k.hasPrefix("tooltabs/") && !k.hasPrefix("splits/") {
                out[k] = .some(nil)
            }
            for (k, v) in out { base[k] = v }
            return out
        }

        func receive(_ changes: [String: String?]) {
            guard !changes.isEmpty else { return }
            let was = base
            for (k, v) in changes { base[k] = v }
            let changed = changes.map { k, v -> (col: String, id: String, data: [String: Any]?) in
                let (c, i) = CloudSync.split(k); return (c, i, v.flatMap { CloudSync.object($0) })
            }
            let agreed = base.compactMapValues { CloudSync.object($0)?["order"] as? Double }
            CloudSync.applyBrowserRecords(changed, to: browser, order: { agreed[$0] }, record: { CloudSync.object(self.base[$0]) },
                                            previous: { CloudSync.object(was[$0]) })
        }
    }

    /// Exchange until quiet; how many records each round rewrote.
    @discardableResult
    func settle(_ a: Device, _ b: Device, rounds: Int = 8) -> [Int] {
        var log: [Int] = []
        for _ in 0..<rounds {
            let fromA = a.scan(); b.receive(fromA)
            let fromB = b.scan(); a.receive(fromB)
            log.append(fromA.count + fromB.count)
            if fromA.isEmpty && fromB.isEmpty { break }
        }
        return log
    }

    /// Both scan before either hears from the other; the server keeps the later write (B's) where both wrote a record.
    func concurrent(_ a: Device, _ b: Device) {
        let fromA = a.scan(), fromB = b.scan()
        var winners = fromA
        for (k, v) in fromB { winners[k] = v }
        a.receive(winners.filter { fromA[$0.key] == nil || fromB[$0.key] != nil })
        b.receive(fromA.filter { fromB[$0.key] == nil })
    }

    func favorites(_ d: Device, _ sid: String) -> [String] { d.browser.tabs.filter { $0.spaceId == sid && $0.pinned }.map(\.url) }
    func today(_ d: Device, _ sid: String) -> [String] {
        d.browser.tabs.filter { $0.spaceId == sid && !$0.pinned && !$0.listPinned && $0.folderId == nil }.map(\.url)
    }

    @discardableResult
    func add(_ d: Device, _ name: String, _ sid: String, favorite: Bool = false, pinned: Bool = false, folder: UUID? = nil) -> UUID {
        let id = UUID()
        d.browser.insertSyncedTab(id: id, url: "https://\(name.lowercased()).test/", title: name, spaceId: sid, pinned: favorite,
                                  folderId: folder, listPinned: pinned)
        return id
    }

    private func twoMacs(legacyB: Bool = false) -> (Device, Device, [UUID]) {
        let a = Device(spaces: ["s1", "s2"]), b = Device(spaces: ["s1", "s2"], legacy: legacyB)
        // A's tab list mixes Favorites, Today and another Space's tabs, as opening tabs next to the active one does.
        var favs: [UUID] = []
        for (i, n) in ["Gmail", "Insta", "Mail", "Telegram", "Whatsapp", "Messenger", "Drive"].enumerated() {
            favs.append(add(a, n, "s1", favorite: true))
            add(a, "Today\(i)", i % 2 == 0 ? "s1" : "s2")
        }
        let f = UUID()
        a.browser.upsertSyncedFolder(id: f, name: "F", spaceId: "s1", collapsed: false)
        add(a, "InF", "s1", folder: f)
        add(a, "Pin", "s1", pinned: true)
        return (a, b, favs)
    }

    func testFavoritesConvergeAndStayPut() {
        let (a, b, favs) = twoMacs()
        let want = favorites(a, "s1")
        let log = settle(a, b)
        XCTAssertEqual(log.dropFirst().reduce(0, +), 0, "rewrites after the first exchange: \(log)")
        XCTAssertEqual(favorites(b, "s1"), want)

        // Each side reorders and opens tabs, then many quiet rounds.
        a.browser.moveTab(favs[4], before: favs[0])
        add(b, "NewOnB", "s1")
        b.browser.moveTab(favs[6], before: favs[2])
        let log2 = settle(a, b)
        XCTAssertEqual(favorites(a, "s1"), favorites(b, "s1"), "\(log2)")
        XCTAssertEqual(today(a, "s1"), today(b, "s1"))
        XCTAssertEqual(settle(a, b), [0])
    }

    /// Both Macs have the same Favorites loaded; their titles change on their own (unread counts) and differ. Nothing
    /// is pushed for that, so a Favorite moved on one Mac at the same moment stays moved on both.
    func testBusyFavoritesLoadedOnBothMacsDontPingPong() {
        let (a, b, favs) = twoMacs()
        settle(a, b)
        for (i, id) in favs.enumerated() {
            let u = a.browser.info(id)!.url
            a.browser.setPageForTesting(id, url: u, title: "Unread (\(i))")
            b.browser.setPageForTesting(id, url: u, title: "Unread (\(i + 5))")
        }
        // A may send a title once more right after opening the pages; the other Mac only takes it, writing nothing
        // back (its own pinned title follows what it received).
        b.receive(a.scan())
        XCTAssertEqual(b.scan().count, 0)
        settle(a, b)
        for (i, id) in favs.enumerated() { b.browser.setPageForTesting(id, url: b.browser.info(id)!.url, title: "Unread (\(i + 20))") }
        XCTAssertEqual(settle(a, b), [0])
        // A moves a Favorite while B's titles keep changing; both write before hearing from the other.
        a.browser.moveTab(favs[5], before: favs[1])
        for id in favs { b.browser.setPageForTesting(id, url: b.browser.info(id)!.url, title: "Unread (99)") }
        let moved = favorites(a, "s1")
        concurrent(a, b)
        settle(a, b)
        XCTAssertEqual(favorites(a, "s1"), moved)
        XCTAssertEqual(favorites(b, "s1"), moved)
        // A tab navigating on one Mac still syncs its page.
        a.browser.setPageForTesting(favs[0], url: "https://gmail.test/inbox/1", title: "Message")
        settle(a, b)
        XCTAssertEqual(b.browser.info(favs[0])?.url, "https://gmail.test/inbox/1")
    }

    /// A Mac on an older Melon lays the groups out differently (Favorites after the Pinned section). This Mac takes its
    /// values as they are (each group is still in order) instead of rewriting them every round.
    func testOlderMelonOnTheOtherMacDoesntPingPong() {
        let (a, b, favs) = twoMacs(legacyB: true)
        let log = settle(a, b)
        XCTAssertLessThanOrEqual(log.count, 3, "\(log)")
        XCTAssertEqual(log.last, 0, "\(log)")
        a.browser.moveTab(favs[3], before: favs[0])
        let log2 = settle(a, b)
        XCTAssertEqual(log2.last, 0, "\(log2)")
        XCTAssertEqual(favorites(a, "s1"), favorites(b, "s1"))
    }

    /// A web tab showing a non-web page for now (an error page, a PDF) keeps its record instead of deleting it everywhere.
    func testNonWebPageKeepsTheRecord() {
        let (a, b, favs) = twoMacs()
        settle(a, b)
        b.browser.setPageForTesting(favs[2], url: "chrome-error://chromewebdata/", title: "")
        XCTAssertEqual(settle(a, b), [0])
        XCTAssertNotNil(a.browser.info(favs[2]))
    }

    func testOtherDevicesToolTabsAndSplitsArentDeletedWhenMissing() {
        XCTAssertFalse(CloudSync.ownsWhenMissing("tooltabs/x", hlc: "001730000000123-0000-dev_a", device: "dev_b"))
        XCTAssertFalse(CloudSync.ownsWhenMissing("splits/x", hlc: "001730000000123-0000-dev_a", device: "dev_b"))
        XCTAssertTrue(CloudSync.ownsWhenMissing("tooltabs/x", hlc: "001730000000123-0000-dev_b", device: "dev_b"))
        XCTAssertTrue(CloudSync.ownsWhenMissing("tabs/x", hlc: "001730000000123-0000-dev_a", device: "dev_b"))
    }

    // MARK: Splits, folders and tool tabs between two Macs

    private func splitId(_ d: Device, _ id: UUID) -> UUID? { d.browser.info(id)?.splitId }

    /// A split made on one Mac shows on the other; separated on the other, it's gone on the first; then all is quiet.
    func testASplitMadeOnOneMacShowsOnTheOtherAndSeparatesBack() {
        let a = Device(spaces: ["s1"]), b = Device(spaces: ["s1"])
        let x = add(a, "X", "s1"), y = add(a, "Y", "s1")
        settle(a, b)
        let g = UUID()
        a.browser.applySyncedSplits([x: g, y: g], layouts: [:])
        settle(a, b)
        XCTAssertEqual(splitId(b, x), g)
        XCTAssertEqual(splitId(b, y), g)
        XCTAssertEqual(settle(a, b), [0], "quiet once agreed")

        b.browser.applySyncedSplits([x: nil, y: nil], layouts: [:])
        settle(a, b)
        XCTAssertNil(splitId(a, x))
        XCTAssertNil(splitId(a, y))
        XCTAssertEqual(settle(a, b), [0])
    }

    /// A split with a tab only one Mac has (its own agent tab): the other Mac shows its tab alone, and never pushes the
    /// tab out of the split.
    func testASplitWithAnotherMacsToolTabStaysWhole() {
        let a = Device(spaces: ["s1"]), b = Device(spaces: ["s1"])
        let x = add(a, "X", "s1")
        let agent = UUID()
        a.browser.insertSyncedToolTab(id: agent, kind: "agents", params: ["run": "r1"], title: "Agent", spaceId: "s1", folderId: nil)
        let g = UUID()
        a.browser.applySyncedSplits([x: g, agent: g], layouts: [:])
        settle(a, b)
        XCTAssertNil(b.browser.info(agent), "another Mac's agent tab doesn't open here")
        XCTAssertNil(splitId(b, x), "a split of one doesn't show")
        XCTAssertEqual(CloudSync.object(b.base["tabs/\(x.uuidString)"])?["splitId"] as? String, g.uuidString, "the record keeps it")
        XCTAssertEqual(splitId(a, x), g)
        XCTAssertEqual(splitId(a, agent), g)
        XCTAssertEqual(settle(a, b), [0])
    }

    /// The same tool tab on both Macs: moved into a folder on one, it's in that folder on the other too (it used to be
    /// ignored there, then pushed back out).
    func testAToolTabMovedIntoAFolderFollowsOnTheOtherMac() {
        let a = Device(spaces: ["s1"]), b = Device(spaces: ["s1"])
        let f = UUID()
        a.browser.upsertSyncedFolder(id: f, name: "Work", spaceId: "s1", collapsed: false)
        let agent = UUID()
        for d in [a, b] { d.browser.insertSyncedToolTab(id: agent, kind: "agents", params: ["run": "r1"], title: "Agent", spaceId: "s1", folderId: nil) }
        settle(a, b)
        a.browser.setFolder(agent, f)
        settle(a, b)
        XCTAssertEqual(b.browser.info(agent)?.folderId, f)
        XCTAssertEqual(a.browser.info(agent)?.folderId, f, "not pushed back out")
        XCTAssertEqual(settle(a, b), [0])
    }

    // MARK: One test per way two devices were found to drift apart

    func testATitleArrivingAfterItsPageIsFollowed() {
        let a = Device(spaces: ["s1"]), b = Device(spaces: ["s1"])
        let id = add(a, "Slow", "s1")
        a.browser.setPageForTesting(id, url: "https://slow.test/page", title: "slow.test/page")
        settle(a, b)
        a.browser.setPageForTesting(id, url: "https://slow.test/page", title: "Slow Page Title")
        settle(a, b)
        XCTAssertEqual(b.browser.info(id)?.title, "Slow Page Title")
        a.browser.setPageForTesting(id, url: "https://slow.test/next", title: "")
        settle(a, b)
        a.browser.setPageForTesting(id, url: "https://slow.test/next", title: "Next")
        let log = settle(a, b)
        XCTAssertEqual(b.browser.info(id)?.url, "https://slow.test/next")
        XCTAssertEqual(b.browser.info(id)?.title, "Next")
        XCTAssertEqual(log.last, 0)
    }

    func testAToolTabFollowsWhereItWasTaken() {
        let a = Device(spaces: ["s1"]), b = Device(spaces: ["s1"])
        let id = UUID()
        a.browser.insertSyncedToolTab(id: id, kind: "files", params: ["dir": "src"], title: "src", spaceId: "s1", folderId: nil)
        // B shows it too (a Space with a folder shows every device's tool tabs).
        b.browser.insertSyncedToolTab(id: id, kind: "files", params: ["dir": "src"], title: "src", spaceId: "s1", folderId: nil)
        settle(a, b)
        a.browser.setPageForTesting(id, url: BrowserModel.toolURL("files", params: ["dir": "docs"]).absoluteString, title: "docs")
        settle(a, b)
        XCTAssertTrue(b.browser.info(id)?.url.contains("dir=docs") == true, b.browser.info(id)?.url ?? "-")
        XCTAssertEqual(b.browser.info(id)?.title, "docs")
        // B restarts with nothing remembered and an older place: it takes the agreed one back, never the other way.
        b.seen = [:]
        b.browser.setPageForTesting(id, url: BrowserModel.toolURL("files", params: ["dir": "src"]).absoluteString, title: "src")
        XCTAssertTrue(b.scan().isEmpty)
    }

    func testANavigationSurvivesAMoveMadeElsewhere() {
        let a = Device(spaces: ["s1"]), b = Device(spaces: ["s1"])
        let x = add(a, "X", "s1"), y = add(a, "Y", "s1")
        settle(a, b)
        b.browser.setPageForTesting(y, url: "https://y.test/mine", title: "Mine")
        a.browser.moveTab(y, before: x)
        let moved = a.scan()
        // The move lands on B before B's own scan has taken its navigation in.
        b.receive(moved)
        XCTAssertEqual(b.browser.info(y)?.url, "https://y.test/mine")
        settle(a, b)
        XCTAssertEqual(a.browser.info(y)?.url, "https://y.test/mine")
    }

    /// A loaded page off screen: the other device's new address, then that page's name in a later record.
    func testALoadedHiddenTabTakesTheNameThatArrivesAfterTheAddress() {
        var t = TabInfo(id: UUID(), title: "Old", url: "https://a.test/old")
        BrowserModel.takeSynced(&t, url: "https://a.test/new", title: "Old", loaded: true, onScreen: false)
        XCTAssertEqual(t.syncedURL, "https://a.test/new")
        BrowserModel.takeSynced(&t, url: nil, title: "New", loaded: true, onScreen: false)
        XCTAssertEqual(t.title, "New")
        XCTAssertEqual(t.url, "https://a.test/old")
        // The page being looked at keeps its own name; the new page's is kept for a relaunch or its next opening.
        BrowserModel.takeSynced(&t, url: nil, title: "Other", loaded: true, onScreen: true)
        XCTAssertEqual(t.title, "New")
        XCTAssertEqual(t.syncedTitle, "Other")
    }

    func testOwnProfileIsWrittenOnlyWhenChosen() {
        XCTAssertNil(CloudSync.recordOwnProfile(own: false, was: nil, prior: nil))
        XCTAssertEqual(CloudSync.recordOwnProfile(own: true, was: nil, prior: nil), true)
        XCTAssertEqual(CloudSync.recordOwnProfile(own: true, was: false, prior: nil), true)
        // Only showing what another device chose, or not having applied it yet, never writes over it.
        XCTAssertEqual(CloudSync.recordOwnProfile(own: false, was: nil, prior: true), true)
        XCTAssertEqual(CloudSync.recordOwnProfile(own: false, was: false, prior: true), true)
        XCTAssertEqual(CloudSync.recordOwnProfile(own: false, was: true, prior: true), false)

        var s = Space(id: "S1", name: "One", profileId: "shared", pinned: [], noteFolders: [], createdAt: 0, updatedAt: 0)
        let on: [String: Any] = ["ownProfile": true], off: [String: Any] = ["ownProfile": false]
        XCTAssertEqual(CloudSync.profilePatch(s, record: on, previous: nil, defaultProfile: "shared"), "__own__")
        XCTAssertNil(CloudSync.profilePatch(s, record: on, previous: on, defaultProfile: "shared"), "unchanged there")
        XCTAssertNil(CloudSync.profilePatch(s, record: off, previous: on, defaultProfile: "shared"), "a named or shared one stays")
        s.profileId = "S1"
        XCTAssertEqual(CloudSync.profilePatch(s, record: off, previous: on, defaultProfile: "shared"), "shared")
        XCTAssertNil(CloudSync.profilePatch(s, record: [:], previous: on, defaultProfile: "shared"), "an older record says nothing")
    }
}

@MainActor
final class SpaceLookSyncTests: XCTestCase {
    func testALookRemovedOnAnotherDeviceIsClearedHereAndAnUnknownOneIsLeft() throws {
        let space = try JSONDecoder().decode(Space.self, from: Data(#"{"id":"s","name":"Work","accent":"112233","accent2":"445566","background":"glass dark","icon":"A","profileId":"p","pinned":[],"noteFolders":[],"createdAt":0,"updatedAt":0}"#.utf8))
        // The other device had a second colour and removed it; it never had a background (an older build).
        let patch = CloudSync.lookPatch(space, record: ["name": "Work", "accent": "112233", "icon": "B"],
                                        previous: ["name": "Work", "accent": "112233", "accent2": "445566", "icon": "A"])
        XCTAssertEqual(patch.keys.sorted(), ["accent2", "icon"])
        XCTAssertTrue(patch["accent2"] is NSNull)
        XCTAssertEqual(patch["icon"] as? String, "B")
        XCTAssertTrue(CloudSync.lookPatch(space, record: ["name": "Work"], previous: nil).isEmpty)
    }
}

final class SyncProfileNameTests: XCTestCase {
    func testEveryDevicesDefaultProfileIsNamedDefaultInRecords() {
        let mine = "2e10ae74", theirs = "5849e391"
        let wire = SyncExtras.wireProfile(mine, defaultId: mine)
        XCTAssertEqual(wire, "default")
        XCTAssertEqual(SyncExtras.localProfile(wire, defaultId: theirs), theirs)
        XCTAssertEqual(SyncExtras.wireProfile("space-own", defaultId: mine), "space-own")
        XCTAssertEqual(SyncExtras.localProfile("space-own", defaultId: theirs), "space-own")
    }
}

@MainActor
final class SyncIdSpellingTests: XCTestCase {
    override func tearDown() { CloudSync.wireIds = [:]; super.tearDown() }

    /// Windows and Linux write lowercase ids: this Mac must write the same records back, not uppercase copies of them
    /// (which closed or duplicated the tabs on every device).
    func testRecordsWithAnotherSpellingOfTheIdAreWrittenBackUnderIt() {
        let sid = "space"
        let folder = "f4cf649d-1111-4222-8333-944444444444", tab = "d6f986e0-1111-4222-8333-944444444444"
        let records: [String: [String: Any]] = [
            "folders/\(folder)": ["spaceId": sid, "name": "Papers", "collapsed": false, "order": 1.0],
            "tabs/\(tab)": ["spaceId": sid, "url": "https://rust-lang.org/", "title": "Rust", "pinned": false, "order": 1.0, "folderId": folder],
        ]
        CloudSync.wireIds = CloudSync.wireIds(liveKeys: records.keys)
        let browser = BrowserModel()
        CloudSync.applyBrowserRecords(records.map { k, v in let (c, i) = CloudSync.split(k); return (col: c, id: i, data: v) },
                                      to: browser, order: { records[$0]?["order"] as? Double }, record: { records[$0] })
        var seen: [String: CloudSync.SeenPage] = [:]
        let out = CloudSync.browserRecords(browser, space: sid, toolsSync: true, splitsSync: true,
                                           agreed: { records[$0]?["order"] as? Double }, prior: { records[$0] }, seen: &seen)
        XCTAssertEqual(out.keys.sorted(), records.keys.sorted())
        XCTAssertEqual(CloudSync.object(out["tabs/\(tab)"])?["folderId"] as? String, folder)
    }

    func testAnIdLiveUnderBothSpellingsKeepsThisMacs() {
        let u = UUID()
        XCTAssertTrue(CloudSync.wireIds(liveKeys: ["tabs/\(u.uuidString)", "tabs/\(u.uuidString.lowercased())"]).isEmpty)
        XCTAssertEqual(CloudSync.wireIds(liveKeys: ["tabs/\(u.uuidString.lowercased())", "spaces/x"])[u], u.uuidString.lowercased())
    }
}
