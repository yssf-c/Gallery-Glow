import Foundation
import Testing
@testable import Gallery_Glow

struct CloseLookTests {
    @Test func catalogMatchesEveryWorkAndItsFrame() throws {
        let works = PaintingData.shared.allPaintings
        #expect(Set(CloseLook.catalog.keys) == Set(works.map(\.id)))
        for painting in works {
            let look = try #require(CloseLook.catalog[painting.id])
            #expect(look.note.count <= 125)
            let ratio = try #require(painting.aspectRatio)
            for screen in [CGSize(width: 1920, height: 1080), CGSize(width: 3840, height: 2160)] {
                let image = CGSize(width: ratio * 1000, height: 1000)
                for fills in [true, false] {
                    let move = look.transform(image: image, screen: screen, fills: fills)
                    let h = screen.width / image.width, v = screen.height / image.height
                    let scale = (fills ? max(h,v) : min(h,v)) * move.scale
                    // Each selected point must end up in the center without needing
                    // edge clamping on our real 16:9 TV frames.
                    #expect(abs(move.offset.width + (look.x - 0.5) * image.width * scale) < 1)
                    #expect(abs(move.offset.height + (look.y - 0.5) * image.height * scale) < 1)
                }
            }
        }
    }

    @Test func edgePointsAlwaysKeepTheScreenCovered() {
        let screen = CGSize(width: 1920, height: 1080)
        for ratio in [0.4, 1, 1.8, 3.0] {
            let image = CGSize(width: 1000 * ratio, height: 1000)
            for x in [0.0, 0.5, 1.0] {
                for y in [0.0, 0.5, 1.0] {
                    let look = CloseLook(x: x, y: y, zoom: 1.6, note: "Detail")
                    for fills in [true, false] {
                        let move = look.transform(image: image, screen: screen, fills: fills)
                        let h = screen.width / image.width, v = screen.height / image.height
                        let scale = (fills ? max(h,v) : min(h,v)) * move.scale
                        #expect(abs(move.offset.width) * 2 + screen.width <= image.width * scale + 0.001)
                        #expect(abs(move.offset.height) * 2 + screen.height <= image.height * scale + 0.001)
                    }
                }
            }
        }
    }

    @Test func invalidInputsAreInert() {
        let look = CloseLook(x: 1, y: 0, zoom: 2.5, note: "Look")
        #expect(look.transform(image: .zero, screen: .zero, fills: false) == CloseLook.Transform())
        #expect(!CloseLook(x: .nan, y: 0, zoom: 2, note: "Bad").isValid)
        #expect(!CloseLook(x: 0, y: 0, zoom: 0, note: "Bad").isValid)
        #expect(!CloseLook(x: 0, y: 0, zoom: 2, note: " ").isValid)
    }
}
