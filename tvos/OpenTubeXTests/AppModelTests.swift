import Foundation
import XCTest
@testable import OpenTubeX

/// A core whose calls wait until the test answers them, so that the test decides
/// the order in which they finish.
private final class HeldCore: CoreInvoking, @unchecked Sendable {
    var onEvent: ((String, Data) -> Void)?
    private let lock = NSLock()
    private var held: [(method: String, continuation: CheckedContinuation<Data, Error>)] = []

    func invoke<Arguments: Encodable>(_ method: String, _ arguments: Arguments) async throws -> Data {
        try await withCheckedThrowingContinuation { continuation in
            lock.withLock { held.append((method, continuation)) }
        }
    }

    /// Waits until `count` calls are held, then takes them.
    func take(_ count: Int) async -> [(method: String, continuation: CheckedContinuation<Data, Error>)] {
        while lock.withLock({ held.count }) < count { await Task.yield() }
        return lock.withLock {
            defer { held.removeAll() }
            return held
        }
    }
}

@MainActor
final class AppModelTests: XCTestCase {
    func testAnOlderReloadDoesNotReplaceANewerOne() async {
        let core = HeldCore()
        let app = AppModel(core: core)
        /// Answers the subscriptions read with one channel, and every other read with nothing usable.
        func answer(_ calls: [(method: String, continuation: CheckedContinuation<Data, Error>)], channel: String) {
            for call in calls {
                let json = call.method == "subscriptions" ? #"[{"id":"\#(channel)","name":"\#(channel)"}]"# : "null"
                call.continuation.resume(returning: Data(json.utf8))
            }
        }

        let older = Task { await app.reloadLibrary() }
        let olderCalls = await core.take(4)
        let newer = Task { await app.reloadLibrary() }
        answer(await core.take(4), channel: "newer")
        await newer.value
        answer(olderCalls, channel: "older")
        await older.value

        XCTAssertEqual(app.subscriptions.map(\.id), ["newer"])
    }
}
