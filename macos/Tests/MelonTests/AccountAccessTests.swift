import CryptoKit
import MelonVault
import XCTest
@testable import Melon

/// "Available on all my devices" (docs/ACCOUNT-ACCESS.md) in the Mac's sync: defaults, what the Space record carries,
/// how a copy binds to its server, and the per-server key handed to the Core.
@MainActor
final class AccountAccessTests: XCTestCase {
    private func space(_ id: String = "S1", folder: FolderBinding? = nil, sync: SpaceSync? = nil) -> Space {
        Space(id: id, name: "S", folder: folder, profileId: "p", pinned: [], noteFolders: [], createdAt: 0, updatedAt: 0, sync: sync)
    }

    func testDefaultsOnForRemoteServersOffForLocalFolders() {
        XCTAssertFalse(space(folder: FolderBinding(path: "/Users/me/repo")).accountAccessOn)
        XCTAssertTrue(space(folder: FolderBinding(path: "~/repo", ssh: "box")).accountAccessOn)
        XCTAssertTrue(space(folder: FolderBinding(path: "/srv", environmentId: "ms2_x")).accountAccessOn)
        var off = SpaceSync(enabled: true); off.accountAccess = false
        XCTAssertFalse(space(folder: FolderBinding(path: "~/repo", ssh: "box"), sync: off).accountAccessOn)
        XCTAssertEqual(off.dict["accountAccess"] as? Bool, false)
    }

    func testRecordValueFollowsTheModelThenTheRecordThenTheDefault() {
        let local = space(folder: FolderBinding(path: "/Users/me/repo"))
        XCTAssertFalse(CloudSync.accountAccess(local, record: nil))
        // A record can't switch it on for a folder of this Mac: another device doesn't share what is here.
        XCTAssertFalse(CloudSync.accountAccess(local, record: ["access": ["account": true]]))
        var on = SpaceSync(enabled: true); on.accountAccess = false
        XCTAssertFalse(CloudSync.accountAccess(space(folder: local.folder, sync: on), record: ["access": ["account": true]]))
        // A copy without a value anywhere: from its owner's environment kind.
        let copy = space(sync: SpaceSync(enabled: true, origin: "remote"))
        XCTAssertTrue(CloudSync.accountAccess(copy, record: ["environment": ["kind": "ssh"]]))
        XCTAssertFalse(CloudSync.accountAccess(copy, record: ["environment": ["kind": "local"]]))
    }

    func testACopyBindsToItsServerOnlyWhenAvailableOnAllDevices() throws {
        let d: [String: Any] = ["environmentId": "ms2_abc", "serverSpaceId": "R1", "folderPath": "/srv/app", "access": ["account": true]]
        let b = try XCTUnwrap(CloudSync.accountBinding("S1", record: d))
        XCTAssertEqual(b["environmentId"] as? String, "ms2_abc")
        XCTAssertEqual(b["remoteSpaceId"] as? String, "R1")
        XCTAssertEqual(b["path"] as? String, "/srv/app")
        var local = d; local["serverSpaceId"] = nil
        XCTAssertEqual(CloudSync.accountBinding("S1", record: local)?["remoteSpaceId"] as? String, "S1", "a local Space keeps its id on its server")
        var off = d; off["access"] = ["account": false]
        XCTAssertNil(CloudSync.accountBinding("S1", record: off))
        var computer = off; computer["environment"] = ["kind": "local"]
        XCTAssertEqual(CloudSync.accountBinding("S1", record: computer)?["environmentId"] as? String, "ms2_abc",
                       "a copy of a computer's Space stays bound when it isn't shared (the Core says so), never a folder here")
        var legacy = d; legacy["environmentId"] = "env_legacy"
        XCTAssertNil(CloudSync.accountBinding("S1", record: legacy), "only a v2 server id can be found through the account")
    }

    func testTheCoreGetsAPerServerSeedThatMatchesTheNodeDerivation() throws {
        let k = Keyring.new(accountId: "acc_1", recoveryKey: Vault.newRecoveryKey())
        let a = try XCTUnwrap(Vault.accountAccessKey(k, serverId: "ms2_aaaa"))
        let b = try XCTUnwrap(Vault.accountAccessKey(k, serverId: "ms2_bbbb"))
        XCTAssertEqual(a.rawRepresentation.count, 32)
        XCTAssertNotEqual(a.rawRepresentation, b.rawRepresentation, "one key per server")
        // The seed rebuilds the same key (what the Core does with it).
        XCTAssertEqual(try Curve25519.Signing.PrivateKey(rawRepresentation: a.rawRepresentation).publicKey.rawRepresentation, a.publicKey.rawRepresentation)
    }
}

@MainActor
final class SecondCopyTests: XCTestCase {
    /// "Off" written under this Mac's own id by a second copy of the install must not stop the sharing chosen here.
    func testOwnOffIsIgnoredOnTheHost() {
        XCTAssertTrue(CloudSync.refusesOff(account: false, hosted: true, chosen: true, writtenHere: true))
        XCTAssertFalse(CloudSync.refusesOff(account: false, hosted: true, chosen: true, writtenHere: false))   // the phone
        XCTAssertFalse(CloudSync.refusesOff(account: false, hosted: false, chosen: true, writtenHere: true))
        XCTAssertFalse(CloudSync.refusesOff(account: true, hosted: true, chosen: true, writtenHere: true))
    }

    /// A tab is only deleted by an install that had it, whatever device id wrote its record.
    func testOnlyAHeldToolTabIsADeletion() {
        let key = "tooltabs/A"
        XCTAssertFalse(CloudSync.isDeletion(key, hlc: "1-0-dev_me", device: "dev_me", held: [], server: ["tooltabs"]))
        XCTAssertTrue(CloudSync.isDeletion(key, hlc: "1-0-dev_other", device: "dev_me", held: [key], server: ["tooltabs"]))
        XCTAssertFalse(CloudSync.isDeletion(key, hlc: "1-0-dev_me", device: "dev_me", held: [key], server: []))
    }

    func testAPartlyIsolatedCopyIsIsolatedInFull() {
        let add = TestIsolation.missing(in: ["MELON_HOME": "/t/h"])
        XCTAssertEqual(add["MELON_MOCK_KEYCHAIN"], "1")
        XCTAssertEqual(add["MELON_APP_SUPPORT"], "/t/h/app-support")
        XCTAssertNil(add["MELON_HOME"])
        XCTAssertTrue(TestIsolation.missing(in: ["PATH": "/bin"]).isEmpty)
    }
}
