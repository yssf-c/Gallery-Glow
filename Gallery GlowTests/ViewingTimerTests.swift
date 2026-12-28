import Foundation
import Testing
@testable import Gallery_Glow

struct ViewingTimerTests {
    @Test func unlimitedIsTheDefault() {
        var timer = ViewingTimer()
        timer.begin()
        #expect(timer.run == nil)
    }

    @Test func backingOutOfCheckoutDoesNotConsumeTheTimer() {
        var timer = ViewingTimer()
        timer.next = .halfHour
        timer.end()
        #expect(timer.next == .halfHour)
        timer.next = nil
        timer.begin()
        #expect(timer.run == nil)
    }

    @Test(arguments: ViewingTimer.Length.allCases)
    func artChangesKeepTheOriginalDeadline(_ length: ViewingTimer.Length) throws {
        let start = ContinuousClock.now
        var timer = ViewingTimer()
        timer.next = length
        timer.begin(at: start)
        let run = try #require(timer.run)
        #expect(timer.next == nil)
        #expect(start.duration(to: run.deadline) == .seconds(length.rawValue * 60))
        timer.begin(at: start.advanced(by: .seconds(10)))
        #expect(timer.run == run)
        #expect(!timer.isDue(run, at: run.deadline.advanced(by: .nanoseconds(-1))))
        #expect(timer.isDue(run, at: run.deadline))
        #expect(timer.isDue(run, at: run.deadline.advanced(by: .seconds(3600))))
        timer.end()
        timer.begin()
        #expect(timer.run == nil)
    }

    @Test func delayedCancellationCannotCloseANewViewing() throws {
        let now = ContinuousClock.now
        var timer = ViewingTimer()
        timer.next = .short
        timer.begin(at: now)
        let first = try #require(timer.run)
        timer.end()
        timer.next = .short
        timer.begin(at: now)
        let second = try #require(timer.run)
        #expect(first.deadline == second.deadline)
        #expect(!timer.isDue(first, at: second.deadline))
        #expect(timer.isDue(second, at: second.deadline))
    }

    @Test func leavingTheViewerCancelsTheSleep() async throws {
        var timer = ViewingTimer()
        timer.next = .twoHours
        timer.begin()
        let run = try #require(timer.run)
        let task = Task { try await run.wait() }
        task.cancel()
        await #expect(throws: CancellationError.self) { try await task.value }
    }
}
