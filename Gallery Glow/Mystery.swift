import Foundation

/// A detail to find: one small circle of a painting, a clue, and what a curator
/// would say once you are standing in front of it. Tools/Where builds the web
/// edition from the same file, so both games always agree.
nonisolated struct Mystery: Decodable, Identifiable, Equatable, Sendable {
    let id: String
    let painting: String
    /// Center in the original image, and radius as a share of its width.
    let x: Double
    let y: Double
    let r: Double
    let habit: String
    let title: String
    /// What the loupe shows, in words, without giving the place away.
    let looks: String
    let clue: String
    let nudge: String
    let `where`: String
    let found: String
    let then: String
    let suspects: [String]
    /// The loupe brightens details that are lost in the dark.
    let lamp: Bool?

    /// A way of looking that works on any painting, not just this one.
    struct Habit: Decodable, Identifiable, Equatable, Sendable {
        let id: String
        let title: String
        let note: String
    }

    private struct File: Decodable {
        let habits: [Habit]
        let cases: [Mystery]
    }

    private static let file: File? = {
        #if SWIFT_PACKAGE
        let bundle = Bundle.module
        #else
        let bundle = Bundle.main
        #endif
        guard let url = bundle.url(forResource: "Cases", withExtension: "json"),
              let data = try? Data(contentsOf: url) else { return nil }
        return try? JSONDecoder().decode(File.self, from: data)
    }()

    static let habits = file?.habits ?? []
    /// Details of paintings that left the catalog are skipped, never shown broken.
    static let all = (file?.cases ?? []).filter { PaintingData.shared.painting(named: $0.painting) != nil }

    var work: Painting? { PaintingData.shared.painting(named: painting) }
    var way: Habit? { Self.habits.first { $0.id == habit } }

    /// The painting among five others that could hold the same colors. The order
    /// comes from the names, so it is the same on every device and every visit.
    var lineup: [String] {
        ([painting] + suspects).sorted {
            (Self.scatter("\(id)/\($0)"), $0) < (Self.scatter("\(id)/\($1)"), $1)
        }
    }

    /// The second hint leaves these three on the wall.
    var shortlist: Set<String> { Set([painting] + suspects.prefix(2)) }

    /// 32-bit FNV-1a. Swift's own hash changes with every launch.
    static func scatter(_ text: String) -> UInt32 {
        text.utf8.reduce(2_166_136_261) { ($0 ^ UInt32($1)) &* 16_777_619 }
    }

    /// Being this close counts. Six percent of the width is just wide enough for
    /// the remote's twelve steps to reach every part of a painting.
    var reach: Double { max(r, 0.06) }

    enum Direction: String, Sendable { case left, right, up, down }
    enum Answer: Equatable, Sendable {
        case here
        case close(Direction)
        case warm(Direction)
        case cold

        var message: String {
            switch self {
            case .here: "There it is."
            case .close(let way): "Very close. A little further \(way.rawValue)."
            case .warm(let way): "Getting warmer. Try further \(way.rawValue)."
            case .cold: "Not in this part."
            }
        }
    }

    /// How a guess compares with the spot. Distances are shares of the width in
    /// both directions, so a circle stays a circle on a wide painting.
    func answer(x guessX: Double, y guessY: Double, aspect: Double) -> Answer {
        let dx = x - guessX, dy = (y - guessY) / aspect
        let away = (dx * dx + dy * dy).squareRoot()
        if away <= reach { return .here }
        let direction: Direction = abs(dx) >= abs(dy) ? (dx < 0 ? .left : .right) : (dy < 0 ? .up : .down)
        if away <= reach * 2.5 { return .close(direction) }
        return away <= 0.3 ? .warm(direction) : .cold
    }

    /// The last hint lights a part of the painting. The spot is inside it, but
    /// never in the middle.
    static let lightRadius = 0.17
    func light(aspect: Double) -> (x: Double, y: Double) {
        let turn = Double(Self.scatter(id) % 360) * .pi / 180
        return (min(1, max(0, x + cos(turn) * 0.08)), min(1, max(0, y + sin(turn) * 0.08 * aspect)))
    }
}

/// Where the loupe can stand when it is moved with a remote: twelve steps across,
/// and as many down as keep the steps square.
nonisolated struct LoupeGrid: Equatable, Sendable {
    static let columns = 12
    let rows: Int
    /// The loupe starts at rest, a little right of the middle and below it. No
    /// detail is near there, so nobody finds one by accident.
    private(set) var column = 7
    private(set) var row: Int

    init(aspect: Double) {
        rows = max(1, Int((Double(Self.columns) / max(0.1, aspect)).rounded(.up)))
        row = min(rows - 1, 5)
    }

    var x: Double { (Double(column) + 0.5) / Double(Self.columns) }
    var y: Double { (Double(row) + 0.5) / Double(rows) }

    /// For VoiceOver, which cannot show where the loupe is.
    var place: String { Self.place(x: x, y: y) }
    static func place(x: Double, y: Double) -> String {
        let across = x < 1.0 / 3 ? "left" : x > 2.0 / 3 ? "right" : nil
        let down = y < 1.0 / 3 ? "top" : y > 2.0 / 3 ? "bottom" : nil
        return switch (down, across) {
        case (nil, nil): "center"
        case (nil, let across?): "\(across), halfway down"
        case (let down?, nil): "\(down), in the middle"
        case (let down?, let across?): "\(down) \(across)"
        }
    }

    /// Returns false at the edge of the painting.
    @discardableResult
    mutating func move(_ direction: Mystery.Direction) -> Bool {
        let before = self
        switch direction {
        case .left: column = max(0, column - 1)
        case .right: column = min(Self.columns - 1, column + 1)
        case .up: row = max(0, row - 1)
        case .down: row = min(rows - 1, row + 1)
        }
        return self != before
    }
}

/// One detail, from the first look to the curator's note. Nothing here counts
/// down or takes points away.
nonisolated struct MysteryRound: Equatable, Sendable {
    enum Phase: Equatable, Sendable { case painting, spot, found }

    let mystery: Mystery
    private(set) var phase = Phase.painting
    private(set) var ruledOut: Set<String> = []
    private(set) var hints = 0
    private(set) var misses = 0
    private(set) var shown = false
    /// Hints used in the current phase.
    private(set) var step = 0

    /// Today's painting hangs at the top of the gallery, so asking which one it
    /// is would be no question at all. That round starts in front of it.
    init(_ mystery: Mystery, paintingIsKnown: Bool = false) {
        self.mystery = mystery
        if paintingIsKnown { phase = .spot }
    }

    /// Returns true when it is the right painting.
    @discardableResult
    mutating func choose(_ painting: String) -> Bool {
        guard phase == .painting, !ruledOut.contains(painting) else { return false }
        guard painting == mystery.painting else {
            ruledOut.insert(painting)
            misses += 1
            return false
        }
        phase = .spot
        step = 0
        return true
    }

    mutating func point(x: Double, y: Double, aspect: Double) -> Mystery.Answer? {
        guard phase == .spot else { return nil }
        let answer = mystery.answer(x: x, y: y, aspect: aspect)
        if answer == .here { phase = .found } else { misses += 1 }
        return answer
    }

    /// A sentence first, then a smaller place to look, and then the answer.
    mutating func hint() {
        guard phase != .found else { return }
        step += 1
        switch (phase, step) {
        case (.painting, 2): ruledOut.formUnion(Set(mystery.lineup).subtracting(mystery.shortlist))
        case (.painting, 3...):
            phase = .spot
            step = 0
            shown = true
        case (.spot, 3...):
            phase = .found
            shown = true
        default: break
        }
        hints += 1
    }

    var hintText: String? {
        guard step > 0 else { return nil }
        return switch phase {
        case .painting: mystery.nudge
        case .spot: mystery.where
        case .found: nil
        }
    }
    var isLit: Bool { phase == .spot && step >= 2 }

    var hintLabel: String {
        switch (phase, step) {
        case (.painting, 0), (.spot, 0): "Hint"
        case (.painting, 1): "Narrow it down"
        case (.spot, 1): "Light the area"
        default: "Show me"
        }
    }

    var summary: String {
        if shown { return "Now you know where to look." }
        if hints == 0 { return misses == 0 ? "Found at first glance." : "Found without a hint." }
        return hints == 1 ? "Found with one hint." : "Found with \(hints) hints."
    }
}

/// What opens full screen: the detail in today's free painting, or all of them.
nonisolated struct Casebook: Identifiable, Equatable, Sendable {
    let id: String
    let title: String
    let mysteries: [Mystery]

    static let all = Casebook(id: "all", title: "The whole casebook", mysteries: Mystery.all)

    /// Always a detail of the painting everyone can open today, so the free game
    /// never shows a locked work full screen. When the paintings come round
    /// again, the next detail does too.
    static func today(on date: Date = Date(), calendar: Calendar = .current) -> Casebook? {
        let painting = PaintingData.shared.paintingOfTheDay(on: date, calendar: calendar)
        let choices = Mystery.all.filter { $0.painting == painting.id }
        guard !choices.isEmpty else { return nil }
        let day = calendar.ordinality(of: .day, in: .year, for: date) ?? 1
        let round = (day - 1) / PaintingData.shared.directorsCut.count
        return Casebook(id: "today", title: "Today’s detail", mysteries: [choices[round % choices.count]])
    }

    /// The one painting this shows full screen, if it only shows one.
    var onlyPainting: String? {
        let works = Set(mysteries.map(\.painting))
        return works.count == 1 ? works.first : nil
    }

    /// What to remember when this opens. Once every detail is found, the whole
    /// casebook starts over.
    func remembered(_ solved: Set<String>) -> Set<String> {
        let ids = Set(mysteries.map(\.id))
        return ids.count > 1 && ids.isSubset(of: solved) ? solved.subtracting(ids) : solved
    }

    /// The first unsolved detail after this one, going round once.
    func next(after id: String?, solved: Set<String>) -> Mystery? {
        let start = id.flatMap { id in mysteries.firstIndex { $0.id == id } }.map { $0 + 1 } ?? 0
        let order = mysteries.indices.map { mysteries[($0 + start) % mysteries.count] }
        return order.first { !solved.contains($0.id) && $0.id != id }
    }
}
