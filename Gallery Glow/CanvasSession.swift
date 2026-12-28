import Foundation

/// How long a painting takes. A finish time is fixed when it starts.
nonisolated enum CanvasLength: Equatable, Sendable {
    case hour, evening, day
    case until(Date)

    func finish(from now: Date, calendar: Calendar = .current) -> Date {
        switch self {
        case .hour: return now.addingTimeInterval(3600)
        case .day: return now.addingTimeInterval(12 * 3600)
        case .until(let time): return min(now.addingTimeInterval(Self.longest), max(time, now.addingTimeInterval(Self.shortest)))
        case .evening:
            // Eleven at night, unless that has gone or is too close to enjoy.
            let hour = calendar.component(.hour, from: now)
            let eleven = calendar.date(bySettingHour: 23, minute: 0, second: 0, of: now)
            guard hour >= 5, let eleven, eleven.timeIntervalSince(now) >= 2 * 3600 else {
                return now.addingTimeInterval(3 * 3600)
            }
            return eleven
        }
    }

    static let shortest: TimeInterval = 15 * 60
    static let longest: TimeInterval = 24 * 3600
    private static let quarter: TimeInterval = 15 * 60

    /// The first time to offer: two hours or so from now, on a quarter of an hour.
    static func suggestedTime(from now: Date) -> Date {
        let goal = now.addingTimeInterval(2 * 3600).timeIntervalSinceReferenceDate
        return Date(timeIntervalSinceReferenceDate: (goal / quarter).rounded(.up) * quarter)
    }

    /// Moves a chosen time by quarters of an hour, within what a session allows.
    static func move(_ time: Date, quarters: Int, from now: Date) -> Date {
        let moved = time.addingTimeInterval(Double(quarters) * quarter)
        let first = suggestedTime(from: now.addingTimeInterval(shortest - 2 * 3600))
        let last = Date(timeIntervalSinceReferenceDate: (now.addingTimeInterval(longest).timeIntervalSinceReferenceDate / quarter).rounded(.down) * quarter)
        return min(last, max(first, moved))
    }
}

/// A painting under way. Two dates say everything, so the television can sleep,
/// restart or show something else and still come back to the right stroke.
nonisolated struct CanvasSession: Codable, Equatable, Sendable {
    let paintingID: String
    private(set) var start: Date
    private(set) var finish: Date
    private(set) var pausedAt: Date?

    init(paintingID: String, start: Date, finish: Date) {
        self.paintingID = paintingID
        self.start = start
        self.finish = max(finish, start.addingTimeInterval(1))
    }

    var duration: TimeInterval { finish.timeIntervalSince(start) }
    var isPaused: Bool { pausedAt != nil }

    func progress(at now: Date) -> Double {
        min(1, max(0, (pausedAt ?? now).timeIntervalSince(start) / duration))
    }

    func isFinished(at now: Date) -> Bool { progress(at: now) >= 1 }

    /// When the canvas looks like this, for the caption while looking ahead.
    func time(at progress: Double, now: Date) -> Date {
        let shift = pausedAt.map { now.timeIntervalSince($0) } ?? 0
        return start.addingTimeInterval(duration * progress + shift)
    }

    mutating func pause(at now: Date) {
        guard pausedAt == nil, !isFinished(at: now) else { return }
        pausedAt = max(now, start)
    }

    /// The finish moves by the length of the pause. If the clock was set back meanwhile
    /// that length is negative, and the painting still goes on from where it was.
    mutating func resume(at now: Date) {
        guard let pausedAt else { return }
        let gone = now.timeIntervalSince(pausedAt)
        start = start.addingTimeInterval(gone)
        finish = finish.addingTimeInterval(gone)
        self.pausedAt = nil
    }

    /// Paints whatever is left in the next few seconds, from exactly here.
    mutating func hurry(at now: Date, over seconds: TimeInterval) {
        resume(at: now)
        let done = progress(at: now)
        guard done < 1 else { return }
        let whole = seconds / (1 - done)
        start = now.addingTimeInterval(-done * whole)
        finish = now.addingTimeInterval(seconds)
    }
}

/// The one painting under way, kept on this device.
nonisolated struct CanvasShelf {
    static let key = "gallery.canvas.session"
    var defaults: UserDefaults = .standard

    func load() -> CanvasSession? {
        guard let data = defaults.data(forKey: Self.key),
              let session = try? JSONDecoder().decode(CanvasSession.self, from: data),
              session.duration > 0, session.duration.isFinite else { return nil }
        return session
    }

    func save(_ session: CanvasSession?) {
        guard let session, let data = try? JSONEncoder().encode(session) else {
            defaults.removeObject(forKey: Self.key)
            return
        }
        defaults.set(data, forKey: Self.key)
    }
}

/// Looking ahead with the remote, without disturbing the session.
nonisolated struct CanvasPeek: Equatable, Sendable {
    /// Progress being looked at, or nil when the canvas shows the present.
    private(set) var progress: Double?
    /// The last time someone used the remote.
    private(set) var touched = Date.distantPast
    static let step = 0.1
    /// Someone who has walked away should find the painting going on without them.
    static let patience: TimeInterval = 90

    /// Right goes on to the next tenth and Left comes back. Never earlier than now.
    mutating func move(forward: Bool, in session: CanvasSession, at time: Date) {
        touched = time
        let now = session.progress(at: time)
        let here = progress ?? now
        let tenth = here / Self.step
        // Skip a stop that is too close to notice.
        let next = forward ? (tenth + 0.3).rounded(.down) + 1 : (tenth - 0.3).rounded(.up) - 1
        let goal = min(1, next * Self.step)
        progress = goal > now + 0.001 ? goal : nil
    }

    /// Any other button also shows that someone is there.
    mutating func touch(at time: Date) { touched = time }

    mutating func end() { progress = nil }

    /// Seconds until looking ahead ends by itself: when the painting gets there, or
    /// when nobody has used the remote for a while. Nil when showing the present.
    func remaining(in session: CanvasSession, at now: Date) -> TimeInterval? {
        guard let progress else { return nil }
        // If the clock was set back, start the wait again rather than wait for hours.
        let patience = min(Self.patience, touched.addingTimeInterval(Self.patience).timeIntervalSince(now))
        guard !session.isPaused else { return max(0, patience) }
        return max(0, min(patience, session.time(at: progress, now: now).timeIntervalSince(now)))
    }
}

/// How long to go on when the display won't take a picture, or says it never showed one.
nonisolated struct CanvasDisplay: Equatable, Sendable {
    private var missedSince: TimeInterval?
    private var repeats = 0
    static let patience: TimeInterval = 2
    /// Some displays may never say that they showed anything, so this has to end.
    static let mostRepeats = 3

    /// There was nothing to draw on. Whether to try again.
    mutating func mayMiss(at now: TimeInterval) -> Bool {
        let since = missedSince ?? now
        missedSince = since
        return now - since < Self.patience
    }

    mutating func found() { missedSince = nil }

    /// The picture was dropped. Whether to draw it again.
    mutating func mayRepeat() -> Bool {
        guard repeats < Self.mostRepeats else { return false }
        repeats += 1
        return true
    }

    mutating func showed() { repeats = 0 }
}

nonisolated extension StrokeFilm {
    /// What is happening on the canvas, in a few words.
    func activity(at progress: Double) -> String {
        if progress >= 1 { return "Finished" }
        if progress < (starts.first ?? 0) { return "A bare canvas" }
        if progress >= settle { return "Letting the paint settle" }
        let chapter = chapters[chapterIndex(at: progress)]
        let subject = chapter.subject.isEmpty ? "the picture" : chapter.subject
        switch chapter.stage {
        case .ground: return "Toning the canvas"
        case .drawing: return "Sketching the main lines"
        case .block: return "A first thin layer for \(subject)"
        case .build: return "Building up \(subject)"
        case .form: return "Shaping \(subject)"
        case .object: return "Painting \(subject)"
        case .detail: return "Going over \(subject)"
        case .accent: return "The last lights and darks"
        }
    }
}
