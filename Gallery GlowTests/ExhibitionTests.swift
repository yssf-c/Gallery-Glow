import Foundation
import Testing
@testable import Gallery_Glow

struct ExhibitionTests {
    @Test func realPaletteCoversEveryPainting() {
        let samples = Pigments.catalog
        #expect(Set(samples.keys) == Set(PaintingData.shared.allPaintings.map(\.id)))
        for sample in samples.values {
            #expect((0...1).contains(sample.luminance))
            #expect(sample.colors.count == 4)
            for hex in sample.colors {
                #expect(hex.count == 7 && hex.first == "#" && UInt32(hex.dropFirst(), radix: 16) != nil)
            }
        }
    }

    @Test func guidedWalksResolveEveryStopAndNeverRepeatAPainting() throws {
        let shows = Exhibition.all
        #expect(shows.map(\.id) == ["evening", "wind", "distance", "light"])
        for show in shows {
            #expect(Set(show.stops.map(\.id)).count == show.stops.count)
            #expect(show.stops.allSatisfy { !$0.note.isEmpty })
            #expect(show.stops.count == (show.id == "light" ? PaintingData.shared.allPaintings.count : 5))
        }
        #expect(Set(shows.prefix(3).flatMap { $0.stops.map(\.id) }).count == 15)
    }

    @Test func lightLoopCrossesEveryPaintingOnceWithNoHardReset() throws {
        let data = PaintingData.shared
        let samples = Dictionary(uniqueKeysWithValues: data.allPaintings.enumerated().map { i, painting in
            (painting.id, Pigments(colors: [], luminance: Double(i) / Double(data.allPaintings.count)))
        })
        let show = try #require(Exhibition.curate(paintings: data, pigments: samples).last)
        let names = show.stops.map(\.id)
        #expect(Set(names) == Set(data.allPaintings.map(\.id)))
        for (a, b) in zip(names, names.dropFirst() + names.prefix(1)) {
            let left = try #require(samples[a])
            let right = try #require(samples[b])
            #expect(abs(left.luminance - right.luminance) <= 2.01 / Double(names.count))
        }
    }

    @Test func manualStepsWrapAndKeepPauseAndPace() {
        for show in Exhibition.all {
            var player = ExhibitionPlayer(show)
            #expect(player.current == show.stops.first)
            player.paused = true
            player.back()
            #expect(player.current == show.stops.last)
            #expect(player.next == show.stops.first)
            player.advance()
            #expect(player.index == 0)
            var seconds = Set<Int>()
            for _ in ExhibitionPlayer.Pace.allCases {
                player.changePace()
                seconds.insert(player.pace.rawValue)
            }
            #expect(seconds == [30, 60, 300, 900])
            #expect(player.pace == .minute)
            #expect(player.paused)
        }
    }
}
