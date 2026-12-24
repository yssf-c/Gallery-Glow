import Foundation
import Metal
import SwiftUI
import UIKit

nonisolated struct ArtRecipe: Decodable, Sendable {
    let id: Int
    let horizon: Float
    let center: Float
    let travel: Float

    static let catalog: [String: ArtRecipe] = {
        guard let url = Bundle.main.url(forResource: "LivingArt", withExtension: "json"),
              let data = try? Data(contentsOf: url),
              let profiles = try? JSONDecoder().decode([String: ArtRecipe].self, from: data)
        else { return [:] }
        return profiles
    }()

    var maskURL: URL? { Bundle.main.url(forResource: "Flow\(id)", withExtension: "png") }

    var rainLabel: String {
        switch id {
        case 1, 3: "Storm light"
        case 9, 11: "Snow"
        default: "Rain"
        }
    }
}

enum ArtWeather: Int, CaseIterable {
    case clear, overcast, rain, local

    func label(for recipe: ArtRecipe) -> String {
        switch self {
        case .clear: "Clear"
        case .overcast: "Overcast"
        case .rain: recipe.rainLabel
        case .local: "Local"
        }
    }

    func conditions(_ local: ArtConditions?) -> ArtConditions {
        switch self {
        case .clear: .clear
        case .overcast: ArtConditions(cloud: 0.8, rain: 0, wind: 0.55)
        case .rain: ArtConditions(cloud: 1, rain: 1, wind: 0.85)
        case .local: local ?? .clear
        }
    }
}

struct LivingArt {
    let recipe: ArtRecipe
    let mask: Image
    let weather: ArtConditions
}

enum ArtRenderer {
    static let available: Bool = {
        guard let device = MTLCreateSystemDefaultDevice(),
              let library = device.makeDefaultLibrary() else { return false }
        return library.functionNames.contains("livingGallery")
    }()

    @concurrent static func loadMask(_ url: URL) async -> UIImage? {
        guard !Task.isCancelled, let image = UIImage(contentsOfFile: url.path) else { return nil }
        return image.preparingForDisplay() ?? image
    }
}

// Applied inside the image's frame, before the screen clips the aspect-fill
// overflow. Shader bounds and masks therefore both cover the full original.
struct PaintingMotion: ViewModifier {
    let art: LivingArt?
    @State private var start = Date()
    @State private var previous: ArtConditions = .clear
    @State private var weatherChanged = Date.distantPast

    @ViewBuilder func body(content: Content) -> some View {
        if let art {
            TimelineView(.animation(minimumInterval: 1.0 / 30)) { tick in
                let date = tick.date
                // Keep single-precision shader inputs stable even after days on display.
                let elapsed = max(0, date.timeIntervalSince(start))
                let seconds = elapsed.truncatingRemainder(dividingBy: 200 * Double.pi)
                let fade = Float(min(1, elapsed * 2))
                let progress = Float(min(1, max(0, date.timeIntervalSince(weatherChanged) / 1.25)))
                let r = art.recipe
                let weather = art.weather
                let phase = weather.sunPhase(at: date)
                let cloud = previous.cloud + (weather.cloud - previous.cloud) * progress
                let rain = previous.rain + (weather.rain - previous.rain) * progress
                let wind = previous.wind + (weather.wind - previous.wind) * progress
                content.layerEffect(
                    ShaderLibrary.livingGallery(
                        .boundingRect, .image(art.mask),
                        .float4(Float(r.id), r.horizon / 170, r.center / 300, r.travel / 300),
                        .float4(Float(seconds), phase, cloud, rain),
                        .float2(wind, fade)
                    ),
                    maxSampleOffset: CGSize(width: 14, height: 14)
                )
            }
            .onAppear { start = Date() }
            .onChange(of: art.weather) { old, _ in
                previous = old
                weatherChanged = Date()
            }
        } else {
            content
        }
    }
}

struct ArtModeBar: View {
    let live: Bool
    let weather: String
    let message: String?

    var body: some View {
        VStack(spacing: 12) {
            HStack(spacing: 6) {
                segment("←   Original", selected: !live)
                segment("Live   →", selected: live)
                if live {
                    Text("↓   \(weather)")
                        .padding(.horizontal, 24)
                        .accessibilityIdentifier("painting-weather")
                        .accessibilityLabel("Down to change weather. \(weather)")
                }
            }
            .font(.system(size: 34, weight: .medium))
            .foregroundStyle(.white)
            .padding(10)
            .background(.black.opacity(0.87), in: Capsule())
            .overlay(Capsule().stroke(.white.opacity(0.25), lineWidth: 1))
            if let message { Text(message).font(.caption) }
            Text("Play/Pause for artwork info · Back to gallery")
                .font(.caption)
        }
        .foregroundStyle(.white)
        .shadow(color: .black.opacity(0.95), radius: 5, y: 2)
    }

    private func segment(_ title: String, selected: Bool) -> some View {
        Text(title)
            .foregroundStyle(selected ? Color.black : .white)
            .padding(.vertical, 12)
            .padding(.horizontal, 28)
            .background(selected ? Color.white : .clear, in: Capsule())
            .accessibilityAddTraits(selected ? .isSelected : [])
    }
}
