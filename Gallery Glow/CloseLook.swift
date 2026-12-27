import Foundation

/// A point of interest, measured in the original image, and magnification
/// relative to a screen-filling view. Identical math for the viewer and tours.
nonisolated struct CloseLook: Decodable, Equatable, Sendable {
    let x: Double
    let y: Double
    let zoom: Double
    let note: String

    static let catalog: [String: CloseLook] = {
        #if SWIFT_PACKAGE
        let bundle = Bundle.module
        #else
        let bundle = Bundle.main
        #endif
        guard let url = bundle.url(forResource: "Details", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let looks = try? JSONDecoder().decode([String: CloseLook].self, from: data)
        else { return [:] }
        return looks.filter { $0.value.isValid }
    }()

    var isValid: Bool {
        (0...1).contains(x) && (0...1).contains(y) && (1...3).contains(zoom)
            && !note.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
    }

    struct Transform: Equatable, Sendable {
        var scale: CGFloat = 1
        var offset = CGSize.zero
    }

    /// Apply to the image itself before the surrounding screen clips it.
    /// On portrait works the initial state has a backdrop, so a simple 2x
    /// scale of the screen would magnify both the painting and the backdrop.
    func transform(image: CGSize, screen: CGSize, fills: Bool) -> Transform {
        guard isValid, [image.width, image.height, screen.width, screen.height]
            .allSatisfy({ $0.isFinite && $0 > 0 }) else { return Transform() }
        let horizontal = screen.width / image.width
        let vertical = screen.height / image.height
        let cover = max(horizontal, vertical)
        let initial = fills ? cover : min(horizontal, vertical)
        let final = cover * CGFloat(zoom)
        func shift(_ focus: Double, _ extent: CGFloat, _ viewport: CGFloat) -> CGFloat {
            let limit = max(0, (extent - viewport) / 2)
            return min(limit, max(-limit, (0.5 - CGFloat(focus)) * extent))
        }
        return Transform(scale: final / initial, offset: CGSize(
            width: shift(x, image.width * final, screen.width),
            height: shift(y, image.height * final, screen.height)))
    }
}
