import Foundation

/// Four sampled colors for the transition, plus the lightness of the whole
/// painting. All sampling happens in Tools/Art, never while browsing on TV.
nonisolated struct Pigments: Decodable, Sendable {
    let colors: [String]
    let luminance: Double

    static let catalog: [String: Pigments] = {
        #if SWIFT_PACKAGE
        let bundle = Bundle.module
        #else
        let bundle = Bundle.main
        #endif
        guard let url = bundle.url(forResource: "Pigments", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let samples = try? JSONDecoder().decode([String: Pigments].self, from: data)
        else { return [:] }
        return samples
    }()
}

nonisolated struct Exhibition: Identifiable, Equatable, Sendable {
    struct Stop: Identifiable, Equatable, Sendable {
        let painting: Painting
        let note: String
        var id: String { painting.id }
    }

    let id: String
    let title: String
    let subtitle: String
    let stops: [Stop]

    static let all = curate(paintings: PaintingData.shared, pigments: Pigments.catalog)

    private init?(id: String, title: String, subtitle: String, stops: [Stop]) {
        guard stops.count >= 2 else { return nil }
        self.id = id
        self.title = title
        self.subtitle = subtitle
        self.stops = stops
    }

    static func curate(paintings: PaintingData, pigments: [String: Pigments]) -> [Exhibition] {
        // The notes point to details rather than paraphrasing the wall labels.
        // Catalog keys are stable across translations and app versions.
        let evening = [
            ("Cuyp/Landscape_with_Herdsmen", "Find the rider in red. How far into the distance can you follow that warmth?"),
            ("Cropsey/Autumn_On_the_Hudson_River", "Start in the bright clearing. Follow the light out to the edges, where the leaves seem to hold it."),
            ("Boudin/The_Beach_at_Villerville", "Look at the thin band of people. Now let your eyes travel up through all that sky."),
            ("Hiroshige/Eight_Views_of_Kanazawa_at_Night", "Follow the flight of the geese. Where would you divide the view into its three sheets?"),
            ("Hopper/Nighthawks", "Watch the light spill onto the pavement. Where would you stand to look in?")
        ]
        let wind = [
            ("Lane/Becalmed_off_Halfway_Rock", "Start with a mast. Trace it down into the water and see where a straight line begins to waver."),
            ("Morisot/The_Harbor_at_Lorient", "Compare the edge of the parasol with the lines of the boats behind it."),
            ("Monet/Cliffs_at_Pourville", "Look for the wind in the grass before you look for it in the sails."),
            ("Homer/Breezing_Up", "Tilt your head until the mast stands upright. What happens to the horizon?"),
            ("Leutze/Washington_Crossing_the_Delaware", "Trace the repeated diagonals of the oars, the flag and the broken ice.")
        ]
        let distance = [
            ("Church/Heart_of_the_Andes", "Start at the waterfall. Take the longest route you can find to the snowy peak."),
            ("Bierstadt/Among_the_Sierra_Nevada", "Find the deer at the water’s edge. Look back up at the mountains with their size in mind."),
            ("Post/A_Brazilian_Landscape", "Notice how the nearest branches frame the landscape. Where does the color begin to fade?"),
            ("Avercamp/Winter_Landscape_with_Ice_Skaters", "Choose one skater. Follow the path you imagine they’ll take through the crowd."),
            ("Constable/Wivenhoe_Park", "Let your eyes travel from the swans across the water. Where do they come to rest?")
        ]
        func stops(_ sequence: [(String, String)]) -> [Stop] {
            sequence.compactMap { key, note in
                paintings.painting(named: key).map { Stop(painting: $0, note: note) }
            }
        }

        // Two interleaved passes through the luminance order form a loop. A
        // viewer can cross the entire tonal range without a white-to-black cut.
        let byLight = paintings.allPaintings.sorted {
            let a = pigments[$0.id]?.luminance ?? 0.5
            let b = pigments[$1.id]?.luminance ?? 0.5
            return a == b ? $0.id < $1.id : a < b
        }
        let rising = byLight.indices.filter { $0.isMultiple(of: 2) }
        let falling = byLight.indices.filter { !$0.isMultiple(of: 2) }.reversed()
        let loop = (rising + falling).map { index in
            let painting = byLight[index]
            return Stop(painting: painting, note: painting.description)
        }

        return [
            Exhibition(id: "evening", title: "After the sun", subtitle: "From golden fields to a diner at night", stops: stops(evening)),
            Exhibition(id: "wind", title: "A gathering wind", subtitle: "Five ways to paint moving water", stops: stops(wind)),
            Exhibition(id: "distance", title: "Into the distance", subtitle: "Small figures in wide landscapes", stops: stops(distance)),
            Exhibition(id: "light", title: "Dark to light", subtitle: "The entire collection, ordered by light", stops: loop)
        ].compactMap { $0 }
    }
}

/// Only user input and an elapsed interval move this cursor. A new presentation
/// always starts at the beginning and never writes to the artist or daily rows.
nonisolated struct ExhibitionPlayer: Equatable, Sendable {
    enum Pace: Int, CaseIterable, Sendable {
        case thirtySeconds = 30, minute = 60, fiveMinutes = 300, quarterHour = 900
        var label: String {
            switch self {
            case .thirtySeconds: "30 seconds"
            case .minute: "1 minute"
            case .fiveMinutes: "5 minutes"
            case .quarterHour: "15 minutes"
            }
        }
    }

    let exhibition: Exhibition
    private(set) var index = 0
    private(set) var pace: Pace = .minute
    var paused = false

    init(_ exhibition: Exhibition) { self.exhibition = exhibition }

    var current: Exhibition.Stop { exhibition.stops[index] }
    var next: Exhibition.Stop { exhibition.stops[(index + 1) % exhibition.stops.count] }

    mutating func advance() { index = (index + 1) % exhibition.stops.count }

    mutating func back() {
        index = (index + exhibition.stops.count - 1) % exhibition.stops.count
    }

    mutating func changePace() {
        switch pace {
        case .thirtySeconds: pace = .minute
        case .minute: pace = .fiveMinutes
        case .fiveMinutes: pace = .quarterHour
        case .quarterHour: pace = .thirtySeconds
        }
    }
}
