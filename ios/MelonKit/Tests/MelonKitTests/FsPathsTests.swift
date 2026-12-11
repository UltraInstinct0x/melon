import Testing
@testable import MelonKit

@Suite struct FsPathsTests {
    @Test func parents() {
        #expect(FsPaths.parent(of: "src/lib") == "src")
        #expect(FsPaths.parent(of: "src") == "")
        #expect(FsPaths.parent(of: "") == nil) // above the Space's folder: the computer says
        #expect(FsPaths.parent(of: "/Users/a") == "/Users")
        #expect(FsPaths.parent(of: "/Users") == "/")
        #expect(FsPaths.parent(of: "/") == nil)
        #expect(FsPaths.parent(of: "C:/Users") == "C:/")
        #expect(FsPaths.parent(of: "C:/") == nil)
        #expect(FsPaths.hasParent(""))
        #expect(!FsPaths.hasParent("/"))
    }

    @Test func typedPaths() {
        #expect(FsPaths.resolve("lib", from: "src") == "src/lib")
        #expect(FsPaths.resolve("./lib/", from: "src") == "src/lib")
        #expect(FsPaths.resolve("..", from: "src") == "")
        #expect(FsPaths.resolve("..", from: "") == "..")
        #expect(FsPaths.resolve("../../x", from: "src") == "../x")
        #expect(FsPaths.resolve("..", from: "/w") == "/")
        #expect(FsPaths.resolve("/etc//hosts", from: "src") == "/etc/hosts")
        #expect(FsPaths.resolve("~/Documents/", from: "src") == "~/Documents")
        #expect(FsPaths.resolve("'/a/My Folder'", from: "") == "/a/My Folder")
        #expect(FsPaths.resolve("C:\\Users\\a", from: "") == "C:/Users/a")
        #expect(FsPaths.resolve("  ", from: "src") == nil)
    }
}
