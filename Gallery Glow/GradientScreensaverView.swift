//
//  GradientScreensaverView.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import CoreGraphics
import Foundation
import Metal
import MetalKit
import QuartzCore
import simd
import SwiftUI
import UIKit

// MARK: - Fluid Gradient View

struct GradientScreensaverView: View {
    let palette: GradientPalette

    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    private let reduceMotionOverride: Bool?
    private var reduceMotion: Bool { reduceMotionOverride ?? systemReduceMotion }
    @State private var isPaused = false
    @FocusState private var hasRemoteFocus: Bool
    @State private var showControls = true
    @State private var controlsDismissalID = UUID()

    private var shouldAnimate: Bool { scenePhase == .active && !reduceMotion && !isPaused }

    init(palette: GradientPalette, reduceMotionOverride: Bool? = nil) {
        self.palette = palette
        self.reduceMotionOverride = reduceMotionOverride
    }

    var body: some View {
        gradient
            .background(Color.black)
            .ignoresSafeArea()
            .overlay(alignment: .bottom) {
                if showControls || (isPaused && !reduceMotion) {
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
                guard !isPaused || reduceMotion else { return }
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
            .onChange(of: reduceMotion) { _, _ in
                showControls = true
                controlsDismissalID = UUID()
            }
            .onPlayPauseCommand {
                // Feedback must update with the command, even while lifecycle
                // changes are cancelling or restarting SwiftUI's async tasks.
                showControls = true
                if !reduceMotion { isPaused.toggle() }
                controlsDismissalID = UUID()
            }
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("gradient-screensaver")
            .accessibilityLabel("\(palette.rawValue) gradient")
            .accessibilityValue(reduceMotion ? "Reduce Motion is on" : (isPaused ? "Paused" : "Playing"))
            .accessibilityHint(reduceMotion ? "Back returns to the gallery." : "Play/Pause toggles motion. Back returns to the gallery.")
            .onExitCommand {
                dismiss()
            }
    }

    @ViewBuilder
    private var gradient: some View {
        if let device = GradientMeshRenderer.device {
            GradientMeshView(device: device, palette: palette, isAnimating: shouldAnimate, scenePhase: scenePhase)
                // A different palette starts over with its own colors and clock.
                .id(palette)
        } else {
            StaticMeshGradient(palette: palette)
        }
    }
}

/// Shown only where Metal does not exist at all, which no Apple TV is.
private struct StaticMeshGradient: View {
    let palette: GradientPalette

    var body: some View {
        let colors = palette.colors
        MeshGradient(
            width: 4,
            height: 4,
            points: (0..<16).map { SIMD2<Float>(Float($0 % 4) / 3, Float($0 / 4) / 3) },
            colors: (0..<16).map { colors[($0 / 4 + $0 % 4) % colors.count] }
        )
    }
}

// MARK: - Metal view

/// The gradient has no fine detail, so it is drawn at 640×360 and stretched by
/// the display hardware. SwiftUI only hears about play and pause, never frames.
private struct GradientMeshView: UIViewRepresentable {
    let device: MTLDevice
    let palette: GradientPalette
    let isAnimating: Bool
    /// Present so that returning to the app refreshes a paused frame.
    let scenePhase: ScenePhase

    func makeCoordinator() -> GradientMeshRenderer {
        GradientMeshRenderer(device: device, palette: palette)
    }

    func makeUIView(context: Context) -> GradientMetalView {
        let view = GradientMetalView(frame: .zero, device: device)
        view.isPaused = true
        view.enableSetNeedsDisplay = false
        view.preferredFramesPerSecond = 60
        view.autoResizeDrawable = false
        view.drawableSize = CGSize(width: 640, height: 360)
        view.colorPixelFormat = GradientMeshRenderer.pixelFormat
        view.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        // Lets screenshots taken with `drawHierarchy` read the frame.
        view.framebufferOnly = false
        view.layer.magnificationFilter = .linear
        (view.layer as? CAMetalLayer)?.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        view.backgroundColor = .black
        view.isOpaque = true
        // Remote focus belongs to the surrounding SwiftUI view.
        view.isUserInteractionEnabled = false
        view.delegate = context.coordinator
        return view
    }

    func updateUIView(_ view: GradientMetalView, context: Context) {
        view.canSubmit = scenePhase == .active
        context.coordinator.setAnimating(isAnimating)
        view.isPaused = !isAnimating
        if !isAnimating { view.drawImmediately() }
    }

    static func dismantleUIView(_ view: GradientMetalView, coordinator: GradientMeshRenderer) {
        view.canSubmit = false
        view.isPaused = true
        view.delegate = nil
    }
}

/// Draws as soon as it is on screen, instead of showing black until the first
/// display-link tick (or forever, when it starts out paused).
private final class GradientMetalView: MTKView {
    var hasCommittedFrame = false
    var canSubmit = false
    var canDraw: Bool {
        canSubmit && window != nil && !bounds.isEmpty && UIApplication.shared.applicationState != .background
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        setNeedsLayout()
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        if isPaused || !hasCommittedFrame { drawImmediately() }
    }

    func drawImmediately() {
        // The system rejects GPU work from background apps.
        guard canDraw else { return }
        draw()
    }
}

// MARK: - Renderer

/// Matches `GradientMeshUniforms` in GradientMeshRenderer.metal.
nonisolated private struct GradientMeshUniforms {
    var colors = simd_float4x4()
    var offsetsX = simd_float4x4()
    var offsetsY = simd_float4x4()
    var ditherFrame: Float = 0
}

/// Owns the animation clock and the color cycle. Everything a frame needs fits
/// in fixed-size values, so drawing never builds an array.
private final class GradientMeshRenderer: NSObject, MTKViewDelegate {
    static let device = MTLCreateSystemDefaultDevice()
    static let pixelFormat = MTLPixelFormat.bgra8Unorm
    /// Kept between scenes, so reopening one does not rebuild it.
    private static var cachedPipeline: MTLRenderPipelineState?

    private static let holdDuration = 20.0
    private static let transitionDuration = 8.0

    private let commandQueue: MTLCommandQueue?
    private let pipeline: MTLRenderPipelineState?

    /// Palette colors as HSBA columns, so transitions move through hue space
    /// instead of muddying through grey.
    private let baseColors: simd_double4x4
    private var currentColors: simd_double4x4
    private var nextColors: simd_double4x4
    private var cycleStart = 0.0

    private var startTime = 0.0
    /// Set while paused. Motion and colors both follow the elapsed time, so
    /// resuming continues from exactly the frame that was showing.
    private var pausedElapsed: Double? = 0

    init(device: MTLDevice, palette: GradientPalette) {
        commandQueue = device.makeCommandQueue()
        pipeline = GradientMeshRenderer.makePipeline(device: device)
        let base = GradientColorGenerator.baseColors(for: palette)
        baseColors = base
        currentColors = GradientColorGenerator.jittered(base)
        nextColors = GradientColorGenerator.jittered(base)
        super.init()
    }

    private static func makePipeline(device: MTLDevice) -> MTLRenderPipelineState? {
        if let cachedPipeline { return cachedPipeline }
        let library = device.makeDefaultLibrary()
        let descriptor = MTLRenderPipelineDescriptor()
        descriptor.vertexFunction = library?.makeFunction(name: "gradientMeshVertex")
        descriptor.fragmentFunction = library?.makeFunction(name: "gradientMeshFragment")
        descriptor.colorAttachments[0].pixelFormat = pixelFormat
        guard descriptor.vertexFunction != nil, descriptor.fragmentFunction != nil else {
            assertionFailure("Gradient shaders are missing from the app")
            return nil
        }
        do {
            cachedPipeline = try device.makeRenderPipelineState(descriptor: descriptor)
        } catch {
            assertionFailure("Gradient pipeline failed: \(error)")
        }
        return cachedPipeline
    }

    func setAnimating(_ animating: Bool) {
        let now = CACurrentMediaTime()
        if animating, let pausedElapsed {
            startTime = now - pausedElapsed
            self.pausedElapsed = nil
        } else if !animating, pausedElapsed == nil {
            pausedElapsed = now - startTime
        }
    }

    // MARK: MTKViewDelegate

    func mtkView(_ view: MTKView, drawableSizeWillChange size: CGSize) {}

    func draw(in view: MTKView) {
        // A display-link callback can be queued before SwiftUI pauses
        // the view. Check before obtaining a drawable on either draw path.
        guard let surface = view as? GradientMetalView, surface.canDraw,
              let pipeline,
              let pass = view.currentRenderPassDescriptor,
              let drawable = view.currentDrawable,
              let commands = commandQueue?.makeCommandBuffer(),
              let encoder = commands.makeRenderCommandEncoder(descriptor: pass) else { return }

        var uniforms = frameUniforms(at: pausedElapsed ?? CACurrentMediaTime() - startTime)
        encoder.setRenderPipelineState(pipeline)
        encoder.setFragmentBytes(&uniforms, length: MemoryLayout<GradientMeshUniforms>.stride, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
        commands.present(drawable)
        commands.commit()
        surface.hasCommittedFrame = true
    }

    // MARK: Frame state

    private func frameUniforms(at time: Double) -> GradientMeshUniforms {
        var uniforms = GradientMeshUniforms()
        setColors(of: &uniforms, at: time)
        Self.setOffsets(of: &uniforms, at: time)
        // Follows the clock, so redrawing a paused frame gives identical pixels.
        uniforms.ditherFrame = Float((time * 60).rounded(.down).truncatingRemainder(dividingBy: 64))
        return uniforms
    }

    /// The slow hue drift is applied to the 4 palette colors rather than to the
    /// finished frame. Hue rotation is a linear matrix and the mesh is a weighted
    /// sum of its control colors, so the picture is the same.
    private func setColors(of uniforms: inout GradientMeshUniforms, at time: Double) {
        let cycleDuration = Self.holdDuration + Self.transitionDuration
        while time - cycleStart >= cycleDuration {
            currentColors = nextColors
            nextColors = GradientColorGenerator.jittered(baseColors)
            cycleStart += cycleDuration
        }
        let progress = Self.easeInOut((time - cycleStart - Self.holdDuration) / Self.transitionDuration)
        let rotation = HueRotation(degrees: 6 * sin(time * 0.15))
        for index in 0..<4 {
            let hsba = Self.lerpHSB(currentColors[index], nextColors[index], progress)
            // Values slightly outside 0...1 are intentional. Clamping before
            // the mesh blends them would change the result.
            let rgb = rotation.apply(to: hsbToRGB(hsba))
            uniforms.colors[index] = SIMD4(Float(rgb.x), Float(rgb.y), Float(rgb.z), 1)
        }
    }

    /// Corners stay pinned so the gradient always covers the screen. Edge points
    /// slide along their edge, and the four interior points wander on layered
    /// sine/cosine paths, so the whole mesh visibly breathes.
    ///
    /// The angles are computed here in double precision. A shader's 32-bit clock
    /// would start to stutter after the gradient has been running for days.
    private static func setOffsets(of uniforms: inout GradientMeshUniforms, at time: Double) {
        // Edge points move ±0.1, which keeps their order.
        func slide(_ frequency: Double, _ phase: Double) -> Float {
            Float(0.1 * sin(time * frequency + phase))
        }
        // Two stacked waves per axis give organic, non-circular paths of at most
        // ±0.15, so neighboring points (1/3 apart) can never cross.
        func drift(_ fx: Double, _ fy: Double, _ phase: Double) -> SIMD2<Float> {
            let wideX: Double = sin(time * fx + phase)
            let fineX: Double = sin(time * fy * 1.7 + phase * 2)
            let wideY: Double = cos(time * fy + phase)
            let fineY: Double = cos(time * fx * 1.3 + phase * 3)
            return SIMD2(Float(0.1 * wideX + 0.05 * fineX), Float(0.1 * wideY + 0.05 * fineY))
        }
        let topLeft = drift(0.42, 0.35, 0), topRight = drift(0.35, 0.46, 1)
        let bottomLeft = drift(0.38, 0.41, 2), bottomRight = drift(0.45, 0.32, 3)

        uniforms.offsetsX[0] = SIMD4(0, slide(0.31, 0.5), slide(0.27, 2.1), 0)
        uniforms.offsetsX[1] = SIMD4(0, topLeft.x, topRight.x, 0)
        uniforms.offsetsX[2] = SIMD4(0, bottomLeft.x, bottomRight.x, 0)
        uniforms.offsetsX[3] = SIMD4(0, slide(0.28, 3.6), slide(0.34, 1.7), 0)

        uniforms.offsetsY[1] = SIMD4(slide(0.24, 1.2), topLeft.y, topRight.y, slide(0.29, 4.0))
        uniforms.offsetsY[2] = SIMD4(slide(0.33, 2.8), bottomLeft.y, bottomRight.y, slide(0.26, 5.3))
    }

    private static func easeInOut(_ linear: Double) -> Double {
        guard linear > 0 else { return 0 }
        guard linear < 1 else { return 1 }
        let remaining = 1 - linear
        return linear < 0.5 ? 2 * linear * linear : 1 - 2 * remaining * remaining
    }

    /// Interpolate two HSBA colors, taking the shortest path around the hue circle.
    private static func lerpHSB(_ a: SIMD4<Double>, _ b: SIMD4<Double>, _ t: Double) -> SIMD4<Double> {
        var delta = b - a
        if delta.x > 0.5 { delta.x -= 1 } else if delta.x < -0.5 { delta.x += 1 }
        var result = a + delta * t
        if result.x < 0 { result.x += 1 } else if result.x >= 1 { result.x -= 1 }
        return result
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

private enum GradientColorGenerator {
    /// The palette's four colors as HSBA columns.
    static func baseColors(for palette: GradientPalette) -> simd_double4x4 {
        var result = simd_double4x4()
        for (index, color) in palette.colors.prefix(4).enumerated() {
            let resolved = color.resolve(in: EnvironmentValues())
            result[index] = rgbToHSBA(red: Double(resolved.red), green: Double(resolved.green),
                                      blue: Double(resolved.blue), alpha: Double(resolved.opacity))
        }
        return result
    }

    /// A fresh variation of the palette in a random order.
    static func jittered(_ base: simd_double4x4) -> simd_double4x4 {
        var result = base
        for index in 0..<4 { result[index] = jitter(result[index]) }
        for index in 0..<3 {
            let other = Int.random(in: index..<4)
            let color = result[index]
            result[index] = result[other]
            result[other] = color
        }
        return result
    }

    /// Jitter in HSB space: nudge hue and brightness while keeping saturation
    /// high. This preserves each palette's neon character instead of
    /// desaturating toward grey the way independent per-RGB-channel noise does.
    private static func jitter(_ hsba: SIMD4<Double>) -> SIMD4<Double> {
        // ±0.03 of the hue circle ≈ ±11°
        var hue = hsba.x + Double.random(in: -0.03...0.03)
        if hue < 0 { hue += 1 } else if hue >= 1 { hue -= 1 }
        let saturation = clamp(hsba.y + Double.random(in: -0.08...0.08), min: 0.6, max: 1.0)
        let brightness = clamp(hsba.z + Double.random(in: -0.1...0.1), min: 0.35, max: 1.0)
        return SIMD4(hue, saturation, brightness, hsba.w)
    }

    private static func clamp(_ value: Double, min lower: Double, max upper: Double) -> Double {
        Swift.max(lower, Swift.min(upper, value))
    }

    private static func rgbToHSBA(red: Double, green: Double, blue: Double, alpha: Double) -> SIMD4<Double> {
        let high = max(red, green, blue)
        let range = high - min(red, green, blue)
        guard high > 0, range > 0 else { return SIMD4(0, 0, high, alpha) }
        var hue: Double
        if high == red {
            hue = (green - blue) / range
        } else if high == green {
            hue = (blue - red) / range + 2
        } else {
            hue = (red - green) / range + 4
        }
        if hue < 0 { hue += 6 }
        return SIMD4(hue / 6, range / high, high, alpha)
    }
}

#Preview {
    GradientScreensaverView(palette: .aurora)
}
