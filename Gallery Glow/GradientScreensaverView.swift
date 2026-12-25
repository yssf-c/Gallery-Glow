//
//  GradientScreensaverView.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import SwiftUI
import UIKit

// MARK: - Fluid Gradient View

struct GradientScreensaverView: View {
    let palette: GradientPalette

    @Environment(\.dismiss) private var dismiss
    @State private var startDate = Date()
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private let reduceMotionOverride: Bool?
    private var reduceMotion: Bool { reduceMotionOverride ?? systemReduceMotion }
    @State private var isPaused = false
    @FocusState private var hasRemoteFocus: Bool
    @State private var pausedAt: Date?
    @State private var showControls = true
    @State private var controlsDismissalID = UUID()

    private var shouldAnimate: Bool { scenePhase == .active && !reduceMotion && !isPaused }

    // Current and next colors stored as HSBA components so transitions
    // interpolate through hue space instead of muddying through grey.
    @State private var colorComponents: [SIMD4<Double>] = []
    @State private var nextColorComponents: [SIMD4<Double>] = []

    // Transition timing is driven outside the render loop so the mesh stays pure.
    @State private var transitionStartDate: Date?
    private let transitionDuration: Double = 8.0
    private let colorChangeInterval: Double = 20.0

    init(palette: GradientPalette, reduceMotionOverride: Bool? = nil) {
        self.palette = palette
        self.reduceMotionOverride = reduceMotionOverride
    }

    var body: some View {
        TimelineView(.animation(minimumInterval: 1.0/30.0, paused: !shouldAnimate)) { timeline in
            let date = pausedAt ?? timeline.date
            let time = date.timeIntervalSince(startDate)

            MeshGradient(
                width: 4,
                height: 4,
                points: meshPoints(time: time),
                resolvedColors: meshColors(at: date, hueDegrees: 6 * sin(time * 0.15)),
                smoothsColors: true
            )
            .ignoresSafeArea()
        }
        .background(Color.black)
        .ignoresSafeArea(.all)
        .onAppear {
            startDate = Date()
            resetColors()
            if !shouldAnimate { pausedAt = Date() }
        }
        .onChange(of: shouldAnimate) { _, animating in
            if animating, let pausedAt {
                let pauseDuration = Date().timeIntervalSince(pausedAt)
                startDate = startDate.addingTimeInterval(pauseDuration)
                if let transitionStartDate {
                    self.transitionStartDate = transitionStartDate.addingTimeInterval(pauseDuration)
                }
                self.pausedAt = nil
            } else if !animating {
                pausedAt = Date()
            }
        }
        .task(id: shouldAnimate) {
            guard shouldAnimate else { return }
            await runColorCycle()
        }
        .overlay(alignment: .bottom) {
            if showControls || isPaused {
                Text(reduceMotion ? "Reduce Motion is on · Back to gallery" :
                     (isPaused ? "Paused · Play/Pause to resume · Back to gallery" : "Play/Pause to pause · Back to gallery"))
                    .font(.caption)
                    .padding(16)
                    .background(.regularMaterial, in: Capsule())
                    .padding(.bottom, 60)
            }
        }
        .task(id: controlsDismissalID) {
            let dismissalID = controlsDismissalID
            // Paused feedback stays visible. A timer from an earlier command
            // must never hide the feedback for a newer resume command.
            guard !isPaused else { return }
            do { try await Task.sleep(for: .seconds(5)) } catch { return }
            guard !Task.isCancelled, dismissalID == controlsDismissalID else { return }
            showControls = false
        }
        .focusable()
        .focused($hasRemoteFocus)
        .defaultFocus($hasRemoteFocus, true)
        .focusEffectDisabled()
        .onChange(of: scenePhase, initial: true) { _, phase in
            hasRemoteFocus = phase == .active
        }
        .task(id: scenePhase == .active) {
            guard scenePhase == .active else { return }
            // When a link launches the app, the home page can still claim its
            // own initial focus after this view appears.
            for _ in 0..<15 {
                if !hasRemoteFocus { hasRemoteFocus = true }
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
        }
        .onPlayPauseCommand {
            guard !reduceMotion else { return }
            // Feedback must update with the command, even while lifecycle
            // changes are cancelling or restarting SwiftUI's async tasks.
            showControls = true
            isPaused.toggle()
            controlsDismissalID = UUID()
        }
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("gradient-screensaver")
        .accessibilityLabel("\(palette.rawValue) gradient")
        .onExitCommand {
            dismiss()
        }
    }

    // MARK: - Mesh geometry

    /// 4×4 control-point grid. Corners stay pinned so the gradient always
    /// covers the screen. Edge points slide along their edge and the four
    /// interior points wander on layered sine/cosine paths, so the whole
    /// mesh visibly breathes instead of only the center drifting.
    private func meshPoints(time: Double) -> [SIMD2<Float>] {
        func p(_ x: Double, _ y: Double) -> SIMD2<Float> {
            SIMD2(Float(x), Float(y))
        }
        let t1 = 1.0 / 3.0
        let t2 = 2.0 / 3.0

        // Interior points: two stacked sines per axis for organic, non-circular
        // paths. Total deviation stays ≤ 0.15 so neighboring points can never
        // cross (2 × 0.15 < 1/3) and never reach an edge.
        let amp = 0.10
        func drift(_ baseX: Double, _ baseY: Double, _ fx: Double, _ fy: Double, _ phase: Double) -> SIMD2<Float> {
            p(baseX + amp * sin(time * fx + phase) + amp * 0.5 * sin(time * fy * 1.7 + phase * 2),
              baseY + amp * cos(time * fy + phase) + amp * 0.5 * cos(time * fx * 1.3 + phase * 3))
        }

        // Edge points slide along their edge (±0.1 keeps their ordering).
        func slide(_ base: Double, _ f: Double, _ phase: Double) -> Double {
            base + 0.1 * sin(time * f + phase)
        }

        return [
            p(0, 0),                            p(slide(t1, 0.31, 0.5), 0),         p(slide(t2, 0.27, 2.1), 0),         p(1, 0),
            p(0, slide(t1, 0.24, 1.2)),         drift(t1, t1, 0.42, 0.35, 0.0),     drift(t2, t1, 0.35, 0.46, 1.0),     p(1, slide(t1, 0.29, 4.0)),
            p(0, slide(t2, 0.33, 2.8)),         drift(t1, t2, 0.38, 0.41, 2.0),     drift(t2, t2, 0.45, 0.32, 3.0),     p(1, slide(t2, 0.26, 5.3)),
            p(0, 1),                            p(slide(t1, 0.28, 3.6), 1),         p(slide(t2, 0.34, 1.7), 1),         p(1, 1),
        ]
    }

    /// Tile the 4 palette colors diagonally across the 4×4 grid so every color
    /// appears and they flow in smooth diagonal bands.
    ///
    /// The slow hue drift is applied to these 4 colors rather than as a
    /// `.hueRotation` filter over the finished frame. Hue rotation is a linear
    /// matrix and the mesh is a weighted sum of its control colors, so rotating
    /// before blending gives the same picture without a second full-screen pass
    /// 30 times a second.
    private func meshColors(at date: Date, hueDegrees: Double) -> [Color.Resolved] {
        var components = interpolatedColors(at: date)
        if components.count < 4 { components = palette.colors.map(colorToSIMD) }
        let rotation = HueRotation(degrees: hueDegrees)
        let base = components.map { hsba in
            let rgb = rotation.apply(to: hsbToRGB(hsba))
            // Values slightly outside 0...1 are intentional. Clamping before
            // the mesh blends them would change the result.
            return Color.Resolved(colorSpace: .sRGB, red: Float(rgb.x), green: Float(rgb.y),
                                  blue: Float(rgb.z), opacity: Float(hsba.w))
        }
        return (0..<16).map { base[($0 / 4 + $0 % 4) % base.count] }
    }

    // MARK: - Color interpolation

    /// Compute transition progress from elapsed time (replaces 121 GCD timers)
    private func transitionProgress(at date: Date) -> Double {
        guard let start = transitionStartDate else { return 0 }
        let elapsed = date.timeIntervalSince(start)
        guard elapsed > 0 else { return 0 }
        if elapsed >= transitionDuration { return 1.0 }
        let linear = elapsed / transitionDuration
        // Ease in-out curve
        return linear < 0.5
            ? 2 * linear * linear
            : 1 - pow(-2 * linear + 2, 2) / 2
    }

    private func interpolatedColors(at date: Date) -> [SIMD4<Double>] {
        let progress = transitionProgress(at: date)
        if progress <= 0 { return colorComponents }
        if progress >= 1.0 { return nextColorComponents }

        return zip(colorComponents, nextColorComponents).map { current, next in
            lerpHSB(current, next, progress)
        }
    }

    /// Interpolate two HSBA colors, taking the shortest path around the hue circle.
    private func lerpHSB(_ a: SIMD4<Double>, _ b: SIMD4<Double>, _ t: Double) -> SIMD4<Double> {
        var dh = b.x - a.x
        if dh > 0.5 { dh -= 1 } else if dh < -0.5 { dh += 1 }
        var h = a.x + dh * t
        if h < 0 { h += 1 } else if h >= 1 { h -= 1 }
        return SIMD4(
            h,
            a.y + (b.y - a.y) * t,
            a.z + (b.z - a.z) * t,
            a.w + (b.w - a.w) * t
        )
    }

    private func resetColors() {
        let initialColors = GradientColorGenerator.generateColors(for: palette)
        colorComponents = initialColors.map { colorToSIMD($0) }
        nextColorComponents = colorComponents
        transitionStartDate = nil
    }

    private func runColorCycle() async {
        // Resume an interrupted transition before scheduling the next palette.
        if let transitionStartDate {
            let remaining = max(0, transitionDuration - Date().timeIntervalSince(transitionStartDate))
            guard await sleep(seconds: remaining) else { return }
            finishColorTransition()
        }
        while !Task.isCancelled {
            guard await sleep(seconds: colorChangeInterval) else { return }

            beginColorTransition(at: Date())

            guard await sleep(seconds: transitionDuration) else { return }

            finishColorTransition()
        }
    }

    private func beginColorTransition(at date: Date) {
        if transitionStartDate != nil {
            colorComponents = nextColorComponents
        }

        let newColors = GradientColorGenerator.generateColors(for: palette)
        nextColorComponents = newColors.map { colorToSIMD($0) }
        transitionStartDate = date
    }

    private func finishColorTransition() {
        colorComponents = nextColorComponents
        transitionStartDate = nil
    }

    private func sleep(seconds: Double) async -> Bool {
        do {
            try await Task.sleep(nanoseconds: UInt64(seconds * 1_000_000_000))
            return !Task.isCancelled
        } catch {
            return false
        }
    }

    // MARK: - HSB Color Helpers

    /// Convert a Color to HSBA components. `getHue` always returns 4 values, so
    /// this is safe for greyscale colors (raw `cgColor.components` is not).
    private func colorToSIMD(_ color: Color) -> SIMD4<Double> {
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(color).getHue(&h, saturation: &s, brightness: &b, alpha: &a)
        return SIMD4<Double>(Double(h), Double(s), Double(b), Double(a))
    }
}

// MARK: - Color math

nonisolated func hsbToRGB(_ hsba: SIMD4<Double>) -> SIMD3<Double> {
    func channel(_ offset: Double) -> Double {
        let k = (offset + hsba.x * 6).truncatingRemainder(dividingBy: 6)
        return hsba.z * (1 - hsba.y * max(0, min(k, 4 - k, 1)))
    }
    return SIMD3(channel(5), channel(3), channel(1))
}

/// The luminance-preserving matrix behind SwiftUI's `hueRotation(_:)`.
nonisolated struct HueRotation {
    private let red, green, blue: SIMD3<Double>

    init(degrees: Double) {
        let radians = degrees * .pi / 180
        let c = cos(radians), s = sin(radians)
        red = SIMD3(0.2126 + 0.7873 * c - 0.2126 * s,
                    0.7152 - 0.7152 * c - 0.7152 * s,
                    0.0722 - 0.0722 * c + 0.9278 * s)
        green = SIMD3(0.2126 - 0.2126 * c + 0.1430 * s,
                      0.7152 + 0.2848 * c + 0.1400 * s,
                      0.0722 - 0.0722 * c - 0.2830 * s)
        blue = SIMD3(0.2126 - 0.2126 * c - 0.7873 * s,
                     0.7152 - 0.7152 * c + 0.7152 * s,
                     0.0722 + 0.9278 * c + 0.0722 * s)
    }

    func apply(to rgb: SIMD3<Double>) -> SIMD3<Double> {
        SIMD3((red * rgb).sum(), (green * rgb).sum(), (blue * rgb).sum())
    }
}

// MARK: - Color Generator

struct GradientColorGenerator {
    static func generateColors(for palette: GradientPalette) -> [Color] {
        let basePalette = palette.colors

        return basePalette.map { color in
            adjustColor(color)
        }.shuffled()
    }

    /// Jitter in HSB space: nudge hue and brightness while keeping saturation
    /// high. This preserves each palette's neon character instead of
    /// desaturating toward grey the way independent per-RGB-channel noise does.
    private static func adjustColor(_ color: Color) -> Color {
        var h: CGFloat = 0, s: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        UIColor(color).getHue(&h, saturation: &s, brightness: &b, alpha: &a)

        // ±0.03 of the hue circle ≈ ±11°
        var hue = Double(h) + Double.random(in: -0.03...0.03)
        if hue < 0 { hue += 1 } else if hue >= 1 { hue -= 1 }

        let sat = clamp(Double(s) + Double.random(in: -0.08...0.08), min: 0.6, max: 1.0)
        let bright = clamp(Double(b) + Double.random(in: -0.1...0.1), min: 0.35, max: 1.0)

        return Color(hue: hue, saturation: sat, brightness: bright, opacity: Double(a))
    }

    private static func clamp(_ value: Double, min lower: Double, max upper: Double) -> Double {
        Swift.max(lower, Swift.min(upper, value))
    }
}

#Preview {
    GradientScreensaverView(palette: .aurora)
}
