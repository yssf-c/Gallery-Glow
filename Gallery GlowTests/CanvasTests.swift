import Foundation
import Testing
@testable import Gallery_Glow

/// Writes small films, byte by byte, as Tools/Canvas/FORMAT.md describes them.
private struct FilmWriter {
    var version: UInt16 = 1
    var id = "Test/Painting"
    var settle: Float = 0.96
    var chapters: [(UInt8, UInt32, String)] = [(0, 0, ""), (2, 2, "the sky"), (3, 4, "the sea"), (7, 7, "")]
    var strokes = 8
    var extra = 0
    var frame: [Float] = [0, 0.1, 1, 0.8]
    var width: UInt16 = 4096

    var data: Data {
        var out = Data(), head = Data()
        func add<T: FixedWidthInteger>(_ value: T, to data: inout Data) {
            withUnsafeBytes(of: value.littleEndian) { data.append(contentsOf: $0) }
        }
        func add(_ text: String, to data: inout Data) {
            data.append(UInt8(text.utf8.count))
            data.append(contentsOf: text.utf8)
        }
        add(id, to: &head)
        for value in frame + [settle] { add(value.bitPattern, to: &head) }
        head.append(UInt8(chapters.count))
        for (stage, first, subject) in chapters {
            head.append(stage)
            add(first, to: &head)
            add(subject, to: &head)
        }
        while head.count % 4 != 0 { head.append(0) }

        out.append(contentsOf: "GGBC".utf8)
        add(version, to: &out)
        add(UInt16(36 + extra), to: &out)
        add(UInt32(strokes), to: &out)
        add(UInt32(head.count), to: &out)
        out.append(head)
        // Every stroke waits and works for the same time, and they fill the session.
        let ticks = UInt16(4_000_000 / (strokes * 2) > 65535 ? 65535 : 4_000_000 / (strokes * 2))
        for index in 0..<strokes {
            add(UInt16(6554 + index), to: &out)
            add(UInt16(13107), to: &out)
            for delta in [Int16(1000), 0, 2000, 0, 3000, -500] { add(delta, to: &out) }
            add(width, to: &out)
            out.append(contentsOf: [255, 128, 10, 20, 30, 230, 40, 50, 60, 200, 100, 0, UInt8(truncatingIfNeeded: index), 0x5A])
            add(ticks, to: &out)
            add(ticks, to: &out)
            out.append(contentsOf: [UInt8](repeating: 0, count: extra))
        }
        add(Self.checksum(out), to: &out)
        return out
    }

    static func checksum(_ data: Data) -> UInt32 {
        var crc = ~UInt32(0)
        for byte in data {
            crc ^= UInt32(byte)
            for _ in 0..<8 {
                let carry = crc & 1 == 1
                crc >>= 1
                if carry { crc ^= 0xEDB8_8320 }
            }
        }
        return ~crc
    }
}

struct StrokeFilmTests {
    @Test func readsAFilm() throws {
        let film = try StrokeFilm(data: FilmWriter().data)
        #expect(film.paintingID == "Test/Painting")
        #expect(film.frame == .init(x: 0, y: 0.1, width: 1, height: 0.8))
        #expect(film.strokeCount == 8)
        #expect(film.values.count == 8 * StrokeFilm.floatsPerStroke)
        #expect(film.chapters.map(\.stage) == [.ground, .block, .build, .accent])
        #expect(film.chapters[1].subject == "the sky")
        #expect(film.chapters[1].start == film.starts[2])
        // The first point is a tenth of 1.25 widths minus the margin; the half width is 1/128.
        #expect(abs(film.values[0]) < 0.1)
        #expect(abs(film.values[8] - 3840 * 4096 / 65535 / 8) < 0.01)
        #expect(zip(film.starts, film.ends).allSatisfy { $0 <= $1 })
        #expect(zip(film.ends, film.starts.dropFirst()).allSatisfy { $0 <= $1 })
        #expect(zip(film.coverage, film.coverage.dropFirst()).allSatisfy { $0 < $1 })
    }

    @Test func aLongerStrideLeavesRoomForLater() throws {
        var writer = FilmWriter()
        writer.extra = 4
        let (film, plain) = (try StrokeFilm(data: writer.data), try StrokeFilm(data: FilmWriter().data))
        #expect(film.values == plain.values)
    }

    @Test func rejectsWhatItCannotPlay() {
        let good = FilmWriter().data
        #expect(throws: StrokeFilm.Failure.truncated) { try StrokeFilm(data: Data()) }
        #expect(throws: StrokeFilm.Failure.notAFilm) { try StrokeFilm(data: Data(repeating: 7, count: 400)) }
        #expect(throws: StrokeFilm.Failure.truncated) { try StrokeFilm(data: good.dropLast(9)) }
        #expect(throws: StrokeFilm.Failure.truncated) { try StrokeFilm(data: good + [0]) }
        #expect(throws: StrokeFilm.Failure.unknownVersion(2)) { try StrokeFilm(data: FilmWriter(version: 2).data) }
        #expect(throws: StrokeFilm.Failure.damaged) { try StrokeFilm(data: FilmWriter(settle: .nan).data) }
        #expect(throws: StrokeFilm.Failure.damaged) { try StrokeFilm(data: FilmWriter(chapters: [(0, 3, "")]).data) }
        #expect(throws: StrokeFilm.Failure.damaged) { try StrokeFilm(data: FilmWriter(chapters: [(9, 0, "")]).data) }
        #expect(throws: StrokeFilm.Failure.damaged) { try StrokeFilm(data: FilmWriter(chapters: [(0, 0, ""), (1, 99, "")]).data) }
        #expect(throws: StrokeFilm.Failure.damaged) { try StrokeFilm(data: FilmWriter(width: 0).data) }
        for frame: [Float] in [[.nan, 0, 1, 1], [0, 0, .infinity, 1], [0.5, 0, 0.6, 1], [0, -0.1, 1, 1], [0, 0, 1, .nan]] {
            #expect(throws: StrokeFilm.Failure.damaged) { try StrokeFilm(data: FilmWriter(frame: frame).data) }
        }
    }

    @Test func noticesAnyFlippedByteWithoutCrashing() {
        let good = FilmWriter().data
        for index in good.indices {
            var bad = good
            bad[index] ^= 0x41
            #expect(throws: StrokeFilm.Failure.self) { try StrokeFilm(data: bad) }
        }
    }

    @Test func aSliceOfALargerFileReadsTheSame() throws {
        let good = FilmWriter().data
        let slice = (Data([1, 2, 3]) + good).dropFirst(3)
        #expect(try StrokeFilm(data: slice).values == StrokeFilm(data: good).values)
    }
}

struct CanvasPlaybackTests {
    private let film: StrokeFilm

    init() throws { film = try StrokeFilm(data: FilmWriter(strokes: 40).data) }

    @Test func timeOnlyMovesForward() {
        for seconds in [20.0, 3600, 43_200] {
            var last = CanvasPosition.bare
            for step in 0...4000 {
                let position = film.position(at: Double(step) / 4000, lasting: seconds)
                #expect(position >= last)
                #expect(position.part >= 0 && position.part < 1.0001)
                last = position
            }
            #expect(last == CanvasPosition(stroke: 40))
        }
        #expect(film.position(at: 0, lasting: 60) == .bare)
    }

    @Test func playsOnWithoutTheValuesTheGPUHolds() {
        var light = film
        light.releaseValues()
        #expect(light.values.isEmpty)
        for step in 0...500 {
            let progress = Double(step) / 500
            #expect(light.position(at: progress, lasting: 3600) == film.position(at: progress, lasting: 3600))
            #expect(light.nextChange(after: progress, lasting: 3600) == film.nextChange(after: progress, lasting: 3600))
        }
        let end = CanvasPosition(stroke: 40)
        #expect(light.draws(from: .bare, to: end).draws == film.draws(from: .bare, to: end).draws)
    }

    @Test func aStrokeTakesAsLongAsAHandDoes() {
        // In six hours the brush still moves at its own pace, then rests.
        let start = film.starts[5], seconds = 21_600.0
        #expect(film.position(at: start + 0.2 / seconds, lasting: seconds).stroke == 5)
        #expect(film.position(at: start + 3 / seconds, lasting: seconds) == CanvasPosition(stroke: 6))
        #expect(film.nextChange(after: start + 3 / seconds, lasting: seconds) == film.starts[6])
        #expect(film.nextChange(after: 0.999, lasting: seconds) == nil)
    }

    @Test func anySeriesOfFramesPaintsEveryStrokeOnce() {
        for steps in [1, 3, 17, 400] {
            for limit in [Float.infinity, 0.4, 0.0001] {
                var here = CanvasPosition.bare
                var done = [Float](repeating: 0, count: 40)
                for step in 1...steps {
                    let goal = film.position(at: Double(step) / Double(steps), lasting: 90)
                    var turns = 0
                    while here < goal {
                        let work = film.draws(from: here, to: goal, upTo: limit)
                        #expect(work.reached > here && work.reached <= goal)
                        for draw in work.draws {
                            for stroke in draw.first..<(draw.first + draw.count) {
                                // No gap and no overlap: paint is translucent.
                                #expect(done[stroke] == draw.from)
                                done[stroke] = draw.to
                            }
                        }
                        here = work.reached
                        turns += 1
                        if turns > 100 { Issue.record("Never arrives"); return }
                    }
                }
                #expect(done == [Float](repeating: 2, count: 40))
            }
        }
    }

    @Test func aFrameNeverPaintsMuchMoreThanItsLimit() {
        let work = film.draws(from: .bare, to: CanvasPosition(stroke: 40), upTo: 0.2)
        #expect(film.coverage[work.reached.stroke] <= 0.2 + film.coverage[1])
        #expect(work.reached.stroke > 0)
    }

    @Test func manySmallStrokesAreSharedOutOverFrames() throws {
        let film = try StrokeFilm(data: FilmWriter(strokes: 10_000, width: 1).data)
        let end = CanvasPosition(stroke: 10_000)
        var here = CanvasPosition.bare, frames = 0
        while here < end, frames < 10 {
            let work = film.draws(from: here, to: end)
            #expect(work.draws.map(\.count).reduce(0, +) <= StrokeFilm.strokesPerDraw)
            here = work.reached
            frames += 1
        }
        #expect(here == end && frames == 3)
    }

    @Test func changingThePaceKeepsThePaint() {
        let painted = CanvasPosition(stroke: 12, part: 0.3)
        #expect(CanvasPosition(stroke: 12, part: 0.1).keeping(painted) == painted)
        #expect(CanvasPosition(stroke: 11, part: 0.9).keeping(painted) == painted)
        #expect(CanvasPosition(stroke: 4).keeping(painted) == CanvasPosition(stroke: 4))
        #expect(CanvasPosition(stroke: 20).keeping(painted) == CanvasPosition(stroke: 20))
        #expect(CanvasPosition.bare.keeping(CanvasPosition(stroke: 1)) == .bare)
        #expect(CanvasPosition(stroke: 3).keeping(nil) == CanvasPosition(stroke: 3))
    }

    @Test func settlesOnlyAfterTheLastStroke() {
        #expect(film.settling(at: film.settle) == 0)
        #expect(film.settling(at: 1) == 1)
        #expect(film.ends.last! <= film.settle + 1e-9)
    }

    @Test func passagesCoverTheSessionWithoutGaps() {
        var at = 0.0, count = 0
        while at < 1 {
            let passage = film.passage(at: at)
            #expect(passage.lowerBound == at && passage.upperBound > at)
            #expect(passage.upperBound == 1 || passage.upperBound - at >= 1.0 / 30)
            #expect(film.passage(at: (at + passage.upperBound) / 2) == passage)
            // Every passage begins and ends between strokes, whatever the pace.
            #expect(film.position(at: at, lasting: 900).part == 0)
            #expect(film.position(at: at, lasting: 900) == film.position(at: at, lasting: 40_000))
            at = passage.upperBound
            count += 1
            if count > 20 { Issue.record("Stuck"); return }
        }
        #expect(count > 1)
    }

    @Test func saysWhatIsHappening() {
        #expect(film.activity(at: 0) == "A bare canvas")
        #expect(film.activity(at: film.starts[3]) == "A first thin layer for the sky")
        #expect(film.activity(at: film.starts[5]) == "Building up the sea")
        #expect(film.activity(at: 0.98) == "Letting the paint settle")
        #expect(film.activity(at: 1) == "Finished")
    }
}

struct CanvasSessionTests {
    private let noon = Date(timeIntervalSinceReferenceDate: 800_000_000)

    @Test func theClockDecides() {
        let session = CanvasSession(paintingID: "a", start: noon, finish: noon + 7200)
        #expect(session.progress(at: noon - 60) == 0)
        #expect(session.progress(at: noon + 3600) == 0.5)
        #expect(session.progress(at: noon + 90_000) == 1)
        #expect(session.time(at: 0.75, now: noon) == noon + 5400)
    }

    @Test func aPauseMovesTheFinish() {
        var session = CanvasSession(paintingID: "a", start: noon, finish: noon + 7200)
        session.pause(at: noon + 1800)
        session.pause(at: noon + 2000)
        #expect(session.progress(at: noon + 50_000) == 0.25)
        #expect(session.time(at: 1, now: noon + 2400) == noon + 7800)
        session.resume(at: noon + 5400)
        session.resume(at: noon + 9000)
        #expect(session.progress(at: noon + 5400) == 0.25)
        #expect(session.finish == noon + 10_800)
        #expect(session.duration == 7200)
        // A clock set back while paused must not lose any of the painting.
        session.pause(at: noon + 5400)
        #expect(session.time(at: 0.25, now: noon) == noon)
        session.resume(at: noon)
        #expect(session.progress(at: noon) == 0.25)
        #expect(session.finish == noon + 5400)
    }

    @Test func finishingNowStartsFromHere() {
        var session = CanvasSession(paintingID: "a", start: noon, finish: noon + 7200)
        session.pause(at: noon + 5400)
        session.hurry(at: noon + 6000, over: 15)
        #expect(!session.isPaused)
        #expect(abs(session.progress(at: noon + 6000) - 0.75) < 1e-6)
        #expect(session.isFinished(at: noon + 6015))
        let done = session
        session.hurry(at: noon + 7000, over: 15)
        #expect(session == done)
        session.pause(at: noon + 7000)
        #expect(!session.isPaused)
    }

    @Test func thisEveningEndsAtElevenOrGivesThreeHours() throws {
        var calendar = Calendar(identifier: .gregorian)
        // Clocks go forward on 29 March 2026 in Amsterdam.
        calendar.timeZone = try #require(TimeZone(identifier: "Europe/Amsterdam"))
        func at(_ day: Int, _ hour: Int, _ minute: Int = 0) throws -> Date {
            try #require(calendar.date(from: DateComponents(year: 2026, month: 3, day: day, hour: hour, minute: minute)))
        }
        #expect(CanvasLength.evening.finish(from: try at(29, 18), calendar: calendar) == (try at(29, 23)))
        #expect(CanvasLength.evening.finish(from: try at(29, 21), calendar: calendar) == (try at(29, 23)))
        let late = try at(28, 22, 30)
        #expect(CanvasLength.evening.finish(from: late, calendar: calendar) == late + 3 * 3600)
        let night = try at(29, 1)
        #expect(CanvasLength.evening.finish(from: night, calendar: calendar) == night + 3 * 3600)
        #expect(CanvasLength.hour.finish(from: late) == late + 3600)
        #expect(CanvasLength.day.finish(from: late) == late + 12 * 3600)
        #expect(CanvasLength.until(late - 5).finish(from: late) == late + CanvasLength.shortest)
        // The clock was set back an hour after someone chose the latest time.
        #expect(CanvasLength.until(late + 25 * 3600).finish(from: late) == late + CanvasLength.longest)
    }

    @Test func aChosenTimeStaysOnQuartersAndWithinADay() {
        let now = noon + 421
        var time = CanvasLength.suggestedTime(from: now)
        #expect(time >= now + 7200 && time < now + 7200 + 900)
        for _ in 0..<200 { time = CanvasLength.move(time, quarters: -1, from: now) }
        #expect(time >= now + CanvasLength.shortest && time < now + CanvasLength.shortest + 900)
        for _ in 0..<200 { time = CanvasLength.move(time, quarters: 4, from: now) }
        #expect(time <= now + CanvasLength.longest && time > now + CanvasLength.longest - 900)
        #expect(time.timeIntervalSinceReferenceDate.truncatingRemainder(dividingBy: 900) == 0)
    }

    @Test func theShelfRemembersOnePainting() throws {
        let name = "canvas-tests-\(UUID().uuidString)"
        let defaults = try #require(UserDefaults(suiteName: name))
        defer { defaults.removePersistentDomain(forName: name) }
        let shelf = CanvasShelf(defaults: defaults)
        #expect(shelf.load() == nil)
        var session = CanvasSession(paintingID: "Monet/Cliffs_at_Pourville", start: noon, finish: noon + 60)
        session.pause(at: noon + 12.25)
        shelf.save(session)
        #expect(shelf.load() == session)
        defaults.set(Data("nonsense".utf8), forKey: CanvasShelf.key)
        #expect(shelf.load() == nil)
        shelf.save(session)
        shelf.save(nil)
        #expect(shelf.load() == nil)
    }

    /// A thousand seconds long, so progress is easy to read.
    private var evening: CanvasSession { CanvasSession(paintingID: "a", start: noon, finish: noon + 1000) }

    @Test func lookingAheadStopsAtTenthsAndNeverGoesBeforeNow() {
        let session = evening
        var peek = CanvasPeek()
        peek.move(forward: false, in: session, at: noon + 340)
        #expect(peek.progress == nil)
        peek.move(forward: true, in: session, at: noon + 340)
        #expect(abs((peek.progress ?? 0) - 0.4) < 1e-9)
        peek.move(forward: true, in: session, at: noon + 340)
        #expect(abs((peek.progress ?? 0) - 0.5) < 1e-9)
        peek.move(forward: false, in: session, at: noon + 340)
        #expect(abs((peek.progress ?? 0) - 0.4) < 1e-9)
        peek.move(forward: false, in: session, at: noon + 340)
        #expect(peek.progress == nil)
        for _ in 0..<20 { peek.move(forward: true, in: session, at: noon + 340) }
        #expect(peek.progress == 1)
        peek.end()
        // A tenth that is almost here is skipped.
        peek.move(forward: true, in: session, at: noon + 385)
        #expect(abs((peek.progress ?? 0) - 0.5) < 1e-9)
    }

    @Test func lookingAheadEndsWhenThePresentGetsThere() {
        let session = evening
        var peek = CanvasPeek()
        #expect(peek.remaining(in: session, at: noon) == nil)
        peek.move(forward: true, in: session, at: noon + 340)
        // The painting reaches four tenths in a minute, before patience runs out.
        #expect(abs((peek.remaining(in: session, at: noon + 340) ?? 0) - 60) < 1e-6)
        #expect(peek.remaining(in: session, at: noon + 400) == 0)
        #expect(peek.remaining(in: session, at: noon + 90_000) == 0)
        // Finishing now brings the present closer.
        var hurried = session
        hurried.hurry(at: noon + 340, over: 11)
        #expect(abs((peek.remaining(in: hurried, at: noon + 340) ?? 0) - 1) < 1e-6)
        peek.end()
        #expect(peek.remaining(in: session, at: noon + 340) == nil)
    }

    @Test func lookingAheadEndsWhenNobodyIsThere() {
        var session = evening
        var peek = CanvasPeek()
        peek.move(forward: true, in: session, at: noon)
        peek.move(forward: true, in: session, at: noon + 5)
        #expect(peek.remaining(in: session, at: noon + 5) == CanvasPeek.patience)
        #expect(peek.remaining(in: session, at: noon + 65) == 30)
        peek.touch(at: noon + 65)
        #expect(peek.remaining(in: session, at: noon + 65) == CanvasPeek.patience)
        #expect(peek.remaining(in: session, at: noon + 156) == 0)
        // The present doesn't move during a pause, but patience still runs out.
        session.pause(at: noon + 65)
        #expect(peek.remaining(in: session, at: noon + 65) == CanvasPeek.patience)
        #expect(peek.remaining(in: session, at: noon + 156) == 0)
        // A clock that was set back must not keep the look ahead open.
        #expect(peek.remaining(in: session, at: noon - 9000) == CanvasPeek.patience)
    }

    @Test func aDisplayThatNeverAnswersIsNotAskedForever() {
        var display = CanvasDisplay(), repeats = 0
        while repeats < 100, display.mayRepeat() { repeats += 1 }
        #expect(repeats == CanvasDisplay.mostRepeats)
        display.showed()
        let again = display.mayRepeat()
        #expect(again)
        // A short gap passes, a long one doesn't, and neither counts toward the next.
        let short = [50, 51.9].map { display.mayMiss(at: $0) }
        display.found()
        let long = [90, 91, 92].map { display.mayMiss(at: $0) }
        #expect(short == [true, true] && long == [true, true, false])
    }
}

struct CanvasFilmsTests {
    @Test func eightPaintingsAreReady() {
        #expect(StrokeFilm.paintings.count == 8)
        #expect(StrokeFilm.paintings.first?.id == "Monet/Cliffs_at_Pourville")
        #expect(!StrokeFilm.paintings.contains { $0.id.hasPrefix("Hopper") })
    }

    @Test(arguments: StrokeFilm.paintings)
    func everyFilmPlaysToTheEnd(_ painting: Painting) throws {
        let url = try #require(StrokeFilm.url(for: painting.id))
        let size = try #require(try url.resourceValues(forKeys: [.fileSizeKey]).fileSize)
        #expect(size < 5_000_000)
        let film = try StrokeFilm.load(painting.id)
        #expect(film.values.allSatisfy { $0.isFinite })
        #expect(film.frame.x >= 0 && film.frame.x + film.frame.width <= 1.0001)
        #expect(film.frame.y >= 0 && film.frame.y + film.frame.height <= 1.0001)
        // Ground, underdrawing and broad work. A long stay at one of them is several chapters.
        var stages: [StrokeFilm.Stage] = []
        for chapter in film.chapters where stages.last != chapter.stage { stages.append(chapter.stage) }
        #expect(Array(stages.prefix(3)) == [.ground, .drawing, .block])
        // The accents wait for everything else. Only thin glazes over the whole picture follow.
        let accents = try #require(film.chapters.firstIndex { $0.stage == .accent })
        let glazes = film.chapters[accents...].drop { $0.stage == .accent }
        #expect(!glazes.isEmpty && glazes.allSatisfy { $0.stage == .detail && $0.subject.isEmpty })
        #expect(film.activity(at: film.chapters[accents].start) == "The last lights and darks")
        #expect(film.activity(at: film.settle - 1e-4) == "Going over the picture")
        #expect(film.ends.last! > 0.955 && film.ends.last! <= film.settle + 1e-6)
        #expect(film.position(at: 1, lasting: 3600) == CanvasPosition(stroke: film.strokeCount))
        // No pause leaves an evening's viewers looking at nothing for long.
        let longest = zip(film.ends, film.starts.dropFirst()).map { $1 - $0 }.max() ?? 0
        #expect(longest * 4 * 3600 < 240)
        // Sentences on screen are built from the subjects.
        #expect(film.chapters.allSatisfy { $0.subject.isEmpty || $0.subject.hasPrefix("the ") })
    }
}
