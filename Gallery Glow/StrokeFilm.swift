import Foundation

/// A finished painting as an ordered list of brush strokes. `Tools/Canvas` plans
/// them; Tools/Canvas/FORMAT.md describes the bytes. The order is imagined, not
/// a record of how the artist worked.
nonisolated struct StrokeFilm: Sendable {
    enum Failure: Error, Equatable { case notAFilm, unknownVersion(Int), truncated, damaged }

    enum Stage: UInt8, Sendable {
        case ground, drawing, block, build, form, object, detail, accent
    }

    /// A stretch of work in one part of the picture.
    struct Chapter: Equatable, Sendable {
        let stage: Stage
        /// "the sky", for example. Empty when the whole picture is meant.
        let subject: String
        let firstStroke: Int
        /// Session progress, 0 to 1, when it begins.
        let start: Double
    }

    /// The part of the artwork on screen, in shares of its width and height.
    struct Frame: Equatable, Sendable { let x, y, width, height: Float }

    static let version = 1
    /// Seven groups of four floats, laid out as `CanvasStroke` in BlankCanvas.metal.
    static let floatsPerStroke = 28
    /// The width of the picture in units: one unit is a pixel on a 4K screen.
    static let units: Float = 3840
    /// The most whole strokes in one draw. A big brush reaches the limit on paint first.
    static let strokesPerDraw = 4096

    let paintingID: String
    let frame: Frame
    /// Progress after which the last stroke is down and the picture settles.
    let settle: Double
    let chapters: [Chapter]
    let strokeCount: Int
    /// Ready to copy to the GPU. Several megabytes, so let go of them once they are there.
    private(set) var values: [Float]
    /// When each stroke begins, and when the next pause begins, in session progress.
    let starts: [Double]
    let ends: [Double]
    /// How long a hand takes over each stroke, in seconds.
    private let hands: [Float]
    /// Canvas covered by all strokes before this one, in screens. One longer than the strokes.
    let coverage: [Float]

    init(data: Data) throws {
        guard data.count >= 20 else { throw Failure.truncated }
        guard data.prefix(4).elementsEqual("GGBC".utf8) else { throw Failure.notAFilm }
        let film = try data.withUnsafeBytes { try Contents(StrokeReader(bytes: $0)) }
        paintingID = film.paintingID
        frame = film.frame
        settle = film.settle
        chapters = film.chapters
        strokeCount = film.starts.count
        values = film.values
        starts = film.starts
        ends = film.ends
        hands = film.hands
        coverage = film.coverage
    }

    /// Call when the GPU has its own copy. Timing and seeking don't need the values.
    mutating func releaseValues() { values = [] }

    /// Everything read from the file, gathered before the film exists.
    private struct Contents {
        var paintingID = ""
        var frame = Frame(x: 0, y: 0, width: 1, height: 1)
        var settle = 1.0
        var chapters: [Chapter] = []
        var values: [Float] = []
        var starts: [Double] = []
        var ends: [Double] = []
        var hands: [Float] = []
        var coverage: [Float] = [0]

        init(_ reader: StrokeReader) throws {
            let version = Int(reader.uint16(4))
            guard version == StrokeFilm.version else { throw Failure.unknownVersion(version) }
            let stride = Int(reader.uint16(6)), count = Int(reader.uint32(8)), head = Int(reader.uint32(12))
            let body = 16 + head
            guard stride >= 36, count > 0, count <= 1_000_000, head <= 65_536,
                  reader.count == body + count * stride + 4 else { throw Failure.truncated }
            guard reader.checksum() == reader.uint32(reader.count - 4) else { throw Failure.damaged }

            var cursor = 16
            func text() throws -> String {
                guard cursor < body else { throw Failure.damaged }
                let length = Int(reader.byte(cursor))
                guard cursor + 1 + length <= body else { throw Failure.damaged }
                defer { cursor += 1 + length }
                guard let text = String(bytes: reader.bytes[(cursor + 1)..<(cursor + 1 + length)], encoding: .utf8) else { throw Failure.damaged }
                return text
            }
            paintingID = try text()
            guard cursor + 21 <= body else { throw Failure.damaged }
            frame = Frame(x: reader.float(cursor), y: reader.float(cursor + 4),
                          width: reader.float(cursor + 8), height: reader.float(cursor + 12))
            settle = Double(reader.float(cursor + 16))
            // Not a number fails all of these too.
            guard frame.width > 0, frame.height > 0, frame.x >= 0, frame.y >= 0,
                  frame.x + frame.width <= 1.0001, frame.y + frame.height <= 1.0001,
                  settle > 0.5, settle < 1 else { throw Failure.damaged }
            let chapterCount = Int(reader.byte(cursor + 20))
            cursor += 21
            var outline: [(stage: Stage, subject: String, first: Int)] = []
            for _ in 0..<chapterCount {
                guard cursor + 5 <= body, let stage = Stage(rawValue: reader.byte(cursor)) else { throw Failure.damaged }
                let first = Int(reader.uint32(cursor + 1))
                guard first < count, first >= (outline.last?.first ?? 0) else { throw Failure.damaged }
                cursor += 5
                outline.append((stage, try text(), first))
            }
            guard outline.first?.first == 0 else { throw Failure.damaged }

            values.reserveCapacity(count * StrokeFilm.floatsPerStroke)
            starts.reserveCapacity(count)
            ends.reserveCapacity(count)
            hands.reserveCapacity(count)
            coverage.reserveCapacity(count + 1)
            var ticks = 0, covered = 0.0
            for index in 0..<count {
                let at = body + index * stride
                // The shader divides by the width.
                guard reader.uint16(at + 16) > 0 else { throw Failure.damaged }
                let (width, length) = append(reader, at)
                ticks += Int(reader.uint16(at + 32))
                starts.append(Double(ticks) / 4_000_000 * settle)
                ticks += Int(reader.uint16(at + 34))
                ends.append(Double(ticks) / 4_000_000 * settle)
                hands.append(0.35 + length / 1400)
                covered += Double(2 * width * (length + 2 * width)) / (3840 * 2160)
                coverage.append(Float(covered))
            }
            let starts = self.starts
            chapters = outline.map { Chapter(stage: $0.stage, subject: $0.subject, firstStroke: $0.first, start: starts[$0.first]) }
        }

        /// Unpacks one stroke and returns its half width and length in units.
        private mutating func append(_ r: StrokeReader, _ at: Int) -> (Float, Float) {
            let units = StrokeFilm.units
            func place(_ offset: Int) -> Float { (Float(r.uint16(at + offset)) / 65535 * 1.25 - 0.125) * units }
            func reach(_ offset: Int) -> Float { Float(r.int16(at + offset)) / 32767 * units }
            func share(_ offset: Int) -> Float { Float(r.byte(at + offset)) / 255 }
            let x = place(0), y = place(2)
            let curve = (x, y, x + reach(4), y + reach(6), x + reach(8), y + reach(10), x + reach(12), y + reach(14))
            let width = Float(r.uint16(at + 16)) / 65535 / 8 * units
            let length = Self.length(of: curve)
            let packed = r.byte(at + 31)
            let (a, b, c, d, e, f, g, h) = curve
            values.append(contentsOf: [a, b, c, d, e, f, g, h])
            values.append(contentsOf: [width, share(18), share(19), length])
            values.append(contentsOf: [share(20), share(21), share(22), share(23)])
            values.append(contentsOf: [share(24), share(25), share(26), share(27)])
            values.append(contentsOf: [share(28), share(29), Float(r.byte(at + 30)), Float(packed >> 4) / 15 * 0.6])
            values.append(contentsOf: [Float(packed & 15) / 15, 0, 0, 0])
            return (width, length)
        }

        /// The same 24 chords as the ribbon that is drawn.
        private static func length(of p: (Float, Float, Float, Float, Float, Float, Float, Float)) -> Float {
            var total: Float = 0, x = p.0, y = p.1
            for step in 1...24 {
                let t = Float(step) / 24, u = 1 - t
                let a = u * u * u, b = 3 * u * u * t, c = 3 * u * t * t, d = t * t * t
                let nx = a * p.0 + b * p.2 + c * p.4 + d * p.6
                let ny = a * p.1 + b * p.3 + c * p.5 + d * p.7
                total += ((nx - x) * (nx - x) + (ny - y) * (ny - y)).squareRoot()
                (x, y) = (nx, ny)
            }
            return max(1, total)
        }
    }
}

/// Little-endian reads. `Contents` checks the bounds first.
nonisolated private struct StrokeReader {
    let bytes: UnsafeRawBufferPointer
    var count: Int { bytes.count }

    func byte(_ at: Int) -> UInt8 { bytes[at] }
    func uint16(_ at: Int) -> UInt16 { UInt16(littleEndian: bytes.loadUnaligned(fromByteOffset: at, as: UInt16.self)) }
    func int16(_ at: Int) -> Int16 { Int16(bitPattern: uint16(at)) }
    func uint32(_ at: Int) -> UInt32 { UInt32(littleEndian: bytes.loadUnaligned(fromByteOffset: at, as: UInt32.self)) }
    func float(_ at: Int) -> Float { Float(bitPattern: uint32(at)) }

    /// CRC-32 of everything before the last four bytes.
    func checksum() -> UInt32 {
        let table: [UInt32] = (0..<256).map { entry in
            (0..<8).reduce(UInt32(entry)) { value, _ in value & 1 == 1 ? (value >> 1) ^ 0xEDB8_8320 : value >> 1 }
        }
        return ~table.withUnsafeBufferPointer { table in
            bytes.dropLast(4).reduce(~UInt32(0)) { ($0 >> 8) ^ table[Int(($0 ^ UInt32($1)) & 255)] }
        }
    }
}

// MARK: - Where the brush is

/// `stroke` strokes are finished and `part` of the next one is down.
nonisolated struct CanvasPosition: Comparable, Sendable {
    var stroke = 0
    var part: Float = 0
    static let bare = CanvasPosition()

    static func < (a: Self, b: Self) -> Bool { (a.stroke, a.part) < (b.stroke, b.part) }

    /// Changing the pace mid-stroke can put the same moment a little earlier in that
    /// stroke. Paint that is already down stays, instead of starting the canvas again.
    func keeping(_ painted: CanvasPosition?) -> CanvasPosition {
        guard let painted, painted > self, self != .bare, painted.stroke - stroke <= 1 else { return self }
        return painted
    }
}

/// One GPU draw: whole strokes, or part of a single one.
nonisolated struct CanvasDraw: Equatable, Sendable {
    let first: Int
    let count: Int
    var from: Float = 0
    /// Past 1, so the very last bristle is included.
    var to: Float = 2
}

nonisolated extension StrokeFilm {
    /// In a long session the brush keeps the speed of a hand and the pauses grow,
    /// instead of every stroke crawling.
    private func end(of stroke: Int, lasting seconds: TimeInterval) -> Double {
        min(ends[stroke], starts[stroke] + Double(hands[stroke]) / max(1, seconds))
    }

    /// The canvas at a moment of a session of this length. Always the same answer
    /// for the same moment, so nothing needs to be saved to come back to it.
    func position(at progress: Double, lasting seconds: TimeInterval) -> CanvasPosition {
        // The first stroke that has not begun.
        var low = 0, high = strokeCount
        while low < high {
            let middle = (low + high) / 2
            if starts[middle] <= progress { low = middle + 1 } else { high = middle }
        }
        guard low > 0 else { return .bare }
        let current = low - 1
        let end = end(of: current, lasting: seconds)
        guard progress < end else { return CanvasPosition(stroke: low) }
        let share = (progress - starts[current]) / (end - starts[current])
        // The hand sets off and arrives gently.
        return CanvasPosition(stroke: current, part: Float(share * (0.6 + share * (1.2 - 0.8 * share))))
    }

    /// The next moment the canvas will look different, or nil once the last stroke
    /// is down. The player sleeps until then.
    func nextChange(after progress: Double, lasting seconds: TimeInterval) -> Double? {
        let position = position(at: progress, lasting: seconds)
        if position.part > 0 { return progress }
        return position.stroke < strokeCount ? max(progress, starts[position.stroke]) : nil
    }

    /// How far the picture has turned into the artwork itself.
    func settling(at progress: Double) -> Float {
        let t = Float(min(1, max(0, (progress - settle) / (1 - settle))))
        return t * t * (3 - 2 * t)
    }

    func chapterIndex(at progress: Double) -> Int {
        max(0, (chapters.firstIndex { $0.start > progress } ?? chapters.count) - 1)
    }

    /// For Reduce Motion: the whole passage a moment belongs to. Even in the shortest
    /// session each takes half a minute to fade in, so nobody sees it move.
    func passage(at progress: Double) -> ClosedRange<Double> {
        let shortest = 1.0 / 30
        var begin = 0.0
        for chapter in chapters.dropFirst() where chapter.start - begin >= shortest {
            if chapter.start > progress { return begin...chapter.start }
            begin = chapter.start
        }
        return begin...1
    }

    /// The draws that take the canvas from one position to a later one, stopping
    /// after about `screens` of paint, or `strokesPerDraw` small strokes, so a long
    /// catch-up never holds up a frame.
    func draws(from: CanvasPosition, to: CanvasPosition, upTo screens: Float = .infinity) -> (draws: [CanvasDraw], reached: CanvasPosition) {
        guard to > from else { return ([], from) }
        if from.stroke == to.stroke {
            return ([CanvasDraw(first: from.stroke, count: 1, from: from.part, to: to.part)], to)
        }
        var draws: [CanvasDraw] = []
        var next = from.stroke
        if from.part > 0 {
            draws.append(CanvasDraw(first: next, count: 1, from: from.part))
            next += 1
        }
        let limit = coverage[next] + screens
        var last = min(to.stroke, next + Self.strokesPerDraw)
        if coverage[last] > limit {
            // The furthest stroke within the limit, but always at least one.
            var low = next, high = last
            while low < high {
                let middle = (low + high) / 2
                if coverage[middle + 1] > limit { high = middle } else { low = middle + 1 }
            }
            last = max(low, min(next + 1, to.stroke))
        }
        if last > next { draws.append(CanvasDraw(first: next, count: last - next)) }
        guard last == to.stroke else { return (draws, CanvasPosition(stroke: last)) }
        if to.part > 0 { draws.append(CanvasDraw(first: last, count: 1, to: to.part)) }
        return (draws, to)
    }
}

// MARK: - The films in the app

nonisolated extension StrokeFilm {
    /// The strokes, or with `jpg` the small preview of them.
    static func url(for paintingID: String, extension type: String = "bin") -> URL? {
        #if SWIFT_PACKAGE
        let bundle = Bundle.module
        #else
        let bundle = Bundle.main
        #endif
        let name = "Canvas_" + paintingID.replacingOccurrences(of: "/", with: "_")
        // Xcode may keep the folder or flatten it into the bundle root.
        return bundle.url(forResource: name, withExtension: type, subdirectory: "Canvases")
            ?? bundle.url(forResource: name, withExtension: type)
    }

    /// Paintings that can be painted, in the order they are offered.
    static let paintings: [Painting] = [
        "Monet/Cliffs_at_Pourville", "Homer/Breezing_Up", "Boudin/The_Beach_at_Villerville",
        "Morisot/The_Harbor_at_Lorient", "Monet/Stacks_of_Wheat_End_of_Summer",
        "Cropsey/Autumn_On_the_Hudson_River", "Constable/Wivenhoe_Park", "Bierstadt/Among_the_Sierra_Nevada",
    ].compactMap { url(for: $0) == nil ? nil : PaintingData.shared.painting(named: $0) }

    static func load(_ paintingID: String) throws -> StrokeFilm {
        guard let url = url(for: paintingID) else { throw Failure.notAFilm }
        let film = try StrokeFilm(data: Data(contentsOf: url, options: .mappedIfSafe))
        guard film.paintingID == paintingID else { throw Failure.notAFilm }
        // The painter gives out every tick, so a finished export ends exactly here.
        guard film.ends.last == film.settle else { throw Failure.damaged }
        return film
    }
}
