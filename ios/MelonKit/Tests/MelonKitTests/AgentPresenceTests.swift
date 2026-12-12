import XCTest
@testable import MelonKit

final class AgentPresenceTests: XCTestCase {
    func testWorkingNeedsTheScreenAndATouchInTheLastFiveMinutes() {
        let now = Date()
        XCTAssertTrue(AgentThreadClient.isWorking(foreground: true, lastTouch: now.addingTimeInterval(-60), now: now))
        XCTAssertFalse(AgentThreadClient.isWorking(foreground: true, lastTouch: now.addingTimeInterval(-301), now: now))
        XCTAssertFalse(AgentThreadClient.isWorking(foreground: false, lastTouch: now, now: now))
        XCTAssertFalse(AgentThreadClient.isWorking(foreground: true, lastTouch: nil, now: now))
    }
}
