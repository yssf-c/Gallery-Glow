import Foundation
import Testing
@testable import Gallery_Glow

/// The rules of "Where is this?". Tools/Where/where.test.mjs checks the web
/// edition against the same values.
struct MysteryTests {
    private func mystery(_ id: String) throws -> Mystery {
        try #require(Mystery.all.first { $0.id == id })
    }
    private func aspect(_ mystery: Mystery) throws -> Double {
        try #require(mystery.work?.aspectRatio)
    }

    @Test func everyPaintingHidesAtLeastOneDetail() throws {
        #expect(Mystery.all.count == 32)
        #expect(Set(Mystery.all.map(\.id)).count == Mystery.all.count)
        #expect(Set(Mystery.all.map(\.painting)) == Set(PaintingData.shared.allPaintings.map(\.id)))
        for item in Mystery.all {
            let ratio = try aspect(item)
            #expect(item.x - item.r >= 0 && item.x + item.r <= 1, "\(item.id) runs off the side")
            #expect(item.y - item.r * ratio >= 0 && item.y + item.r * ratio <= 1, "\(item.id) runs off the top or bottom")
            #expect(item.way != nil)
            for text in [item.title, item.looks, item.clue, item.nudge, item.where, item.found, item.then] {
                #expect(!text.trimmingCharacters(in: .whitespaces).isEmpty)
            }
        }
        #expect(Set(Mystery.all.map(\.habit)) == Set(Mystery.habits.map(\.id)))
    }

    @Test func detailsAreNewToSomeoneWhoKnowsTheCloserLooks() throws {
        // The note on this one is about the ducks. The far trees only happen to
        // stand near the middle of its view.
        for item in Mystery.all where item.id != "grove" {
            let look = try #require(CloseLook.catalog[item.painting])
            let dx = item.x - look.x, dy = (item.y - look.y) / (try aspect(item))
            #expect((dx * dx + dy * dy).squareRoot() > item.reach, "\(item.id) repeats the closer look")
        }
    }

    @Test func theWallHangsSixPaintingsInTheSameOrderEverywhere() throws {
        for item in Mystery.all {
            #expect(item.lineup.count == 6 && Set(item.lineup).count == 6)
            #expect(item.lineup.allSatisfy { PaintingData.shared.painting(named: $0) != nil })
            #expect(item.shortlist.count == 3 && item.shortlist.contains(item.painting))
        }
        #expect(Mystery.scatter("cash-register") == 3_277_026_264)
        #expect(Mystery.scatter("naïve") == 2_577_008_683)
        #expect(try mystery("cash-register").lineup == [
            "Hiroshige/Eight_Views_of_Kanazawa_at_Night", "Munch/Linde_Frieze", "Bierstadt/Among_the_Sierra_Nevada",
            "Leutze/Washington_Crossing_the_Delaware", "Homer/Breezing_Up", "Hopper/Nighthawks"
        ])
    }

    @Test func guessesAreMeasuredInCirclesAndPointTheRightWay() throws {
        let item = try mystery("cash-register")
        #expect(item.answer(x: 0.263, y: 0.508, aspect: 2) == .here)
        #expect(item.answer(x: 0.263 + 0.0599, y: 0.508, aspect: 2) == .here)
        #expect(item.answer(x: 0.263, y: 0.508 - 0.119, aspect: 2) == .here)
        #expect(item.answer(x: 0.263 + 0.061, y: 0.508, aspect: 2) == .close(.left))
        #expect(item.answer(x: 0.263, y: 0.508 - 0.122, aspect: 2) == .close(.down))
        #expect(item.answer(x: 0.05, y: 0.508, aspect: 2) == .warm(.right))
        #expect(item.answer(x: 0.263, y: 0.95, aspect: 2) == .warm(.up))
        #expect(item.answer(x: 0.9, y: 0.5, aspect: 2) == .cold)
        #expect(Mystery.Answer.close(.left).message == "Very close. A little further left.")
        #expect(Mystery.Answer.warm(.up).message == "Getting warmer. Try further up.")
    }

    @Test func theRemoteReachesEveryDetailInAFewSteps() throws {
        for item in Mystery.all {
            let ratio = try aspect(item)
            var grid = LoupeGrid(aspect: ratio)
            switch item.answer(x: grid.x, y: grid.y, aspect: ratio) {
            case .here, .close: Issue.record("\(item.id) is next to the loupe already")
            case .warm, .cold: break
            }
            var steps = 0
            // Walk toward it one step at a time, the way a person would.
            while item.answer(x: grid.x, y: grid.y, aspect: ratio) != .here, steps < 20 {
                let dx = item.x - grid.x, dy = (item.y - grid.y) / ratio
                grid.move(abs(dx) >= abs(dy) ? (dx < 0 ? .left : .right) : (dy < 0 ? .up : .down))
                steps += 1
            }
            #expect(steps <= 9, "\(item.id) took \(steps) steps")
        }
    }

    @Test func theLoupeStopsAtTheFrame() {
        for ratio in [1.516, 1.778, 2.204] {
            for direction in [Mystery.Direction.left, .right, .up, .down] {
                var grid = LoupeGrid(aspect: ratio)
                var moves = 0
                while grid.move(direction) { moves += 1 }
                #expect(moves < LoupeGrid.columns)
                #expect((0...1).contains(grid.x) && (0...1).contains(grid.y))
                let past = grid.move(direction)
                #expect(!past)
            }
        }
    }

    @Test func aRoundGoesFromTheWallToTheSpot() throws {
        let item = try mystery("anchor")
        var round = MysteryRound(item)
        let early = round.point(x: item.x, y: item.y, aspect: 1.778)
        #expect(early == nil)
        // Choosing the same wrong painting twice is still one mistake.
        let wrong = [round.choose(item.suspects[0]), round.choose(item.suspects[0])]
        #expect(wrong == [false, false])
        #expect(round.misses == 1 && round.phase == .painting)
        let right = round.choose(item.painting)
        #expect(right && round.phase == .spot)
        let far = round.point(x: 0.95, y: 0.9, aspect: 1.778)
        #expect(far == .cold)
        let there = round.point(x: item.x, y: item.y, aspect: 1.778)
        #expect(there == .here)
        #expect(round.phase == .found && round.misses == 2)
        #expect(round.summary == "Found without a hint.")
        round.hint()
        #expect(round.hints == 0)

        var clean = MysteryRound(item)
        clean.choose(item.painting)
        _ = clean.point(x: item.x, y: item.y, aspect: 1.778)
        #expect(clean.summary == "Found at first glance.")
    }

    @Test func todaysRoundStartsInFrontOfThePainting() throws {
        let item = try mystery("anchor")
        var round = MysteryRound(item, paintingIsKnown: true)
        #expect(round.phase == .spot && round.misses == 0 && round.hints == 0)
        round.hint()
        #expect(round.hintText == item.where)
        let there = round.point(x: item.x, y: item.y, aspect: 1.778)
        #expect(there == .here && round.summary == "Found with one hint.")
    }

    @Test func theLoupeSaysWhereItIs() {
        #expect(LoupeGrid.place(x: 0.5, y: 0.5) == "center")
        #expect(LoupeGrid.place(x: 0.1, y: 0.5) == "left, halfway down")
        #expect(LoupeGrid.place(x: 0.5, y: 0.9) == "bottom, in the middle")
        #expect(LoupeGrid.place(x: 0.9, y: 0.1) == "top right")
        #expect(LoupeGrid(aspect: 1.778).place == "bottom, in the middle")
    }

    @Test func hintsNarrowTheSearchAndNeverRuleOutTheAnswer() throws {
        for item in Mystery.all {
            var round = MysteryRound(item)
            #expect(round.hintText == nil && round.hintLabel == "Hint")
            round.hint()
            #expect(round.hintText == item.nudge && round.ruledOut.isEmpty)
            round.hint()
            #expect(Set(item.lineup).subtracting(round.ruledOut) == item.shortlist)
            round.hint()
            #expect(round.phase == .spot && round.shown && round.hintText == nil)
            round.hint()
            #expect(round.hintText == item.where && !round.isLit)
            round.hint()
            #expect(round.isLit && round.phase == .spot)
            round.hint()
            #expect(round.phase == .found && round.summary == "Now you know where to look.")
        }
    }

    @Test func theLitAreaContainsTheSpotButDoesNotPointAtIt() throws {
        for item in Mystery.all {
            let ratio = try aspect(item)
            let light = item.light(aspect: ratio)
            let dx = item.x - light.x, dy = (item.y - light.y) / ratio
            let away = (dx * dx + dy * dy).squareRoot()
            #expect(away < Mystery.lightRadius, "\(item.id)")
            #expect((0...1).contains(light.x) && (0...1).contains(light.y))
        }
    }

    @Test func todaysDetailIsAlwaysInTheFreePainting() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = try #require(TimeZone(identifier: "America/Toronto"))
        let first = try #require(calendar.date(from: DateComponents(year: 2027, month: 1, day: 1, hour: 12)))
        var seen = Set<String>()
        for day in 0..<365 {
            let date = try #require(calendar.date(byAdding: .day, value: day, to: first))
            let book = try #require(Casebook.today(on: date, calendar: calendar))
            #expect(book.mysteries.count == 1)
            #expect(book.onlyPainting == PaintingData.shared.paintingOfTheDay(on: date, calendar: calendar).id)
            seen.insert(book.mysteries[0].id)
        }
        #expect(seen.count == Mystery.all.count, "a year of free days shows every detail")
        #expect(Casebook.all.onlyPainting == nil)
    }

    @Test func theCasebookOffersEachUnsolvedDetailOnce() {
        let book = Casebook.all
        var solved = Set<String>(), current: String?
        for expected in book.mysteries {
            let next = book.next(after: current, solved: solved)
            #expect(next == expected)
            current = next?.id
            solved.insert(expected.id)
        }
        #expect(book.next(after: current, solved: solved) == nil)
        #expect(book.next(after: book.mysteries.last?.id, solved: []) == book.mysteries.first)
        // Opening a finished casebook starts it over. One daily detail never does.
        #expect(book.remembered(solved).isEmpty)
        #expect(book.remembered(["anchor"]) == ["anchor"])
        #expect(Casebook.today()?.remembered(solved) == solved)
        solved.remove("anchor")
        #expect(book.next(after: current, solved: solved)?.id == "anchor")
    }
}
