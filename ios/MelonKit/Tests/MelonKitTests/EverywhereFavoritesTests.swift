import XCTest
@testable import MelonKit

final class EverywhereFavoritesTests: XCTestCase {
    private func space(_ id: String, own: Bool = false) -> SyncedSpace {
        var s = SyncedSpace(id: id, name: id, order: 0, environment: .local)
        s.ownProfile = own
        return s
    }

    func testSameProfileShowsTheSameTabAndAnOwnProfileGetsItsOwn() {
        var fav = SyncedTab(id: "mail", spaceId: "A", content: .web(url: "https://mail.example.com/x"), title: "Mail",
                            pinned: true, pinnedURL: "https://mail.example.com/")
        fav.everywhere = true
        let spaces = [space("A"), space("B"), space("C", own: true)]
        let b = EverywhereFavorites.tabs(in: "B", all: [fav], spaces: spaces)
        XCTAssertEqual(b.map(\.id), ["mail"])
        XCTAssertEqual(b[0].spaceId, "A", "its own Space's data store, so the same page")
        XCTAssertEqual(b[0].foreign, true)
        let c = EverywhereFavorites.tabs(in: "C", all: [fav], spaces: spaces)
        XCTAssertEqual(c.map(\.id), ["mail~C"])
        XCTAssertEqual(c[0].spaceId, "C")
        XCTAssertEqual(c[0].webURL?.absoluteString, "https://mail.example.com/")
        XCTAssertEqual(EverywhereFavorites.primaryId("mail~C"), "mail")
        XCTAssertEqual(EverywhereFavorites.tabs(in: "A", all: [fav], spaces: spaces).map(\.id), ["mail"])
    }
}
