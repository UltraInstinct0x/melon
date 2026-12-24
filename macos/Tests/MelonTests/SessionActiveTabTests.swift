import XCTest
@testable import Melon

/// A relaunch opens the last Space on the tab that was in front there (not its first tab), every other Space remembers
/// its own, and a split comes back whole. Synthetic fixture only; the session lives in a scratch folder.
@MainActor
final class SessionActiveTabTests: XCTestCase {
    private var dir: URL!

    override func setUp() async throws {
        dir = FileManager.default.temporaryDirectory.appendingPathComponent("melon-session-\(UUID().uuidString)")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
    }
    override func tearDown() async throws { try? FileManager.default.removeItem(at: dir) }

    /// Two Spaces with a Favorite, a pinned tab and Today tabs each, saved to the scratch folder.
    private func model() -> (BrowserModel, [String: UUID]) {
        let m = BrowserModel()
        m.session = SessionStore(directory: dir)
        var ids: [String: UUID] = [:]
        m.performBatch {
            for sp in ["a", "b"] {
                for (n, kind) in [("fav", 0), ("pin", 1), ("t1", 2), ("t2", 2), ("t3", 2)] {
                    let id = UUID(); ids["\(sp)-\(n)"] = id
                    m.insertSyncedTab(id: id, url: "https://\(sp)-\(n).test/", title: "\(sp)-\(n)", spaceId: sp,
                                      pinned: kind == 0, folderId: nil, listPinned: kind == 1)
                }
            }
        }
        return (m, ids)
    }

    private func relaunch(on space: String) -> BrowserModel {
        let b = BrowserModel()
        b.session = SessionStore(directory: dir)
        b.restoreSession(activeSpace: space)
        return b
    }

    func testNewTabStartupPreservesTodayTabsAndToolsAcrossSpaces() {
        let (m, t) = model()
        m.currentSpaceId = "a"
        m.select(t["a-t1"]!)
        let folder = UUID()
        m.upsertSyncedFolder(id: folder, name: "Reading", spaceId: "a", collapsed: true, parentId: nil)
        let item = UUID()
        m.insertSyncedTab(id: item, url: "https://reading.test/", title: "Reading", spaceId: "a",
                          pinned: false, folderId: folder)
        let terminal = UUID(), files = UUID()
        m.insertSyncedToolTab(id: terminal, kind: "terminal", params: ["sid": "t1"], title: "zsh", spaceId: "a", folderId: nil)
        m.insertSyncedToolTab(id: files, kind: "files", params: ["dir": "src"], title: "src", spaceId: "b", folderId: nil)
        let expected = Set(m.tabs.map(\.id))
        m.persistSession()
        let b = BrowserModel()
        b.session = SessionStore(directory: dir)
        XCTAssertFalse(b.restoreSession(activeSpace: "a", startFresh: true))
        XCTAssertNil(b.activeTabId)
        XCTAssertTrue(b.awakeTabs.isEmpty)
        XCTAssertEqual(Set(b.tabs.map(\.id)), expected)
        XCTAssertEqual(b.info(item)?.folderId, folder)
        let fresh = b.newTab()
        XCTAssertEqual(b.activeTabId, fresh)
        b.persistSession()
        let next = relaunch(on: "a")
        XCTAssertEqual(Set(next.tabs.map(\.id)), expected)
        XCTAssertEqual(next.info(terminal)?.toolKind, "terminal")
        XCTAssertEqual(next.info(files)?.spaceId, "b")
        XCTAssertEqual(next.info(t["a-t1"]!)?.spaceId, "a")
        XCTAssertEqual(next.info(t["b-t1"]!)?.spaceId, "b")
    }

    func testSecondaryWindowsRoundTripSeparatelyFromTheMainSession() throws {
        let (m, t) = model()
        m.currentSpaceId = "b"
        m.select(t["b-t2"]!)
        let store = SessionStore(directory: dir)
        let original = store.load().map(\.id)
        let frame = CGRect(x: 80, y: 70, width: 1000, height: 700)
        let snapshot = try XCTUnwrap(m.windowSnapshot(frame: frame))
        store.saveAdditionalWindows([snapshot, snapshot])
        let windows = store.takeAdditionalWindows()
        XCTAssertEqual(windows.count, 2)
        XCTAssertTrue(store.takeAdditionalWindows().isEmpty)
        let saved = try XCTUnwrap(windows.first)
        XCTAssertEqual(saved.frame, frame)
        let other = BrowserModel()
        XCTAssertTrue(other.restoreSession(window: saved))
        XCTAssertEqual(other.currentSpaceId, "b")
        XCTAssertEqual(other.activeTabId, t["b-t2"]!)
        XCTAssertEqual(store.load().map(\.id), original)
        let privateWindow = BrowserModel()
        privateWindow.isPrivateWindow = true
        XCTAssertNil(privateWindow.windowSnapshot())
        XCTAssertFalse(privateWindow.restoreSession(window: saved))
    }

    func testReopensOnTheTabThatWasInFront() {
        let (m, t) = model()
        m.currentSpaceId = "b"
        m.select(t["b-t2"]!)
        m.currentSpaceId = "a"
        m.select(t["a-t3"]!)
        let b = relaunch(on: "a")
        XCTAssertEqual(b.activeTabId, t["a-t3"]!)
        // The other Space opens on its own front tab, not its first.
        b.currentSpaceId = "b"
        XCTAssertEqual(b.activeTabId, t["b-t2"]!)
    }

    func testAFavoriteOrPinnedTabInFrontComesBackInFront() {
        let (m, t) = model()
        m.currentSpaceId = "a"
        m.select(t["a-fav"]!)
        XCTAssertEqual(relaunch(on: "a").activeTabId, t["a-fav"]!)
        m.select(t["a-pin"]!)
        let b = relaunch(on: "a")
        XCTAssertEqual(b.activeTabId, t["a-pin"]!)
        // Only the one in front loads (lazy restore).
        XCTAssertEqual(b.awakeTabs, [t["a-pin"]!])
    }

    func testASplitComesBackWholeOnItsFocusedPane() {
        let (m, t) = model()
        m.currentSpaceId = "a"
        m.splitTabs(t["a-t1"]!, with: t["a-t3"]!)
        m.focusPane(t["a-t3"]!)
        let b = relaunch(on: "a")
        XCTAssertEqual(b.activeTabId, t["a-t3"]!)
        XCTAssertEqual(Set(b.paneOrder), [t["a-t1"]!, t["a-t3"]!])
    }

    /// Sessions saved before the front tab was recorded open on the tab used most recently.
    func testOlderSessionsUseTheMostRecentTab() {
        let a = UUID(), b = UUID(), c = UUID()
        XCTAssertEqual(BrowserModel.launchTab(in: "s", saved: [(a, "s", false, 10), (b, "s", false, 30), (c, "x", false, 50)]), b)
        XCTAssertEqual(BrowserModel.launchTab(in: "s", saved: [(a, "s", false, 10), (b, "s", true, 5)]), b)
        XCTAssertEqual(BrowserModel.launchTab(in: "s", saved: [(a, "s", false, nil), (b, "s", false, nil)]), a)
        XCTAssertNil(BrowserModel.launchTab(in: "s", saved: [(c, "x", true, 1)]))
    }
}
