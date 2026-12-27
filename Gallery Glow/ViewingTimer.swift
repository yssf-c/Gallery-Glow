import Foundation

/// A one-use timer for a full-screen viewing, separate from the time per
/// painting in an exhibition. Checkout and browsing never start its clock.
nonisolated struct ViewingTimer: Equatable, Sendable {
    enum Length: Int, CaseIterable, Sendable {
        case short = 15, halfHour = 30, hour = 60, twoHours = 120

        var label: String {
            switch self {
            case .short: "15 minutes"
            case .halfHour: "30 minutes"
            case .hour: "1 hour"
            case .twoHours: "2 hours"
            }
        }

        var duration: Duration { .seconds(rawValue * 60) }
    }

    struct Run: Equatable, Sendable {
        let id = UUID()
        let deadline: ContinuousClock.Instant

        // One wake-up. A scene suspension, daylight saving or a change to
        // the wall clock must not extend the time the viewer chose.
        func wait() async throws {
            try await ContinuousClock().sleep(until: deadline)
            try Task.checkCancellation()
        }
    }

    var next: Length?
    private(set) var run: Run?

    mutating func begin(at now: ContinuousClock.Instant = .now) {
        guard run == nil, let next else { return }
        run = Run(deadline: now.advanced(by: next.duration))
        self.next = nil
    }

    mutating func end() { run = nil }

    func isDue(_ expected: Run, at now: ContinuousClock.Instant = .now) -> Bool {
        run == expected && now >= expected.deadline
    }
}
