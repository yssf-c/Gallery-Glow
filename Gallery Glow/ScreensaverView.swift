//
//  ScreensaverView.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import CoreGraphics
import CoreImage
import Foundation
import ImageIO
import Observation
import SwiftUI
import UIKit

struct ScreensaverView: View {
    let painting: Painting
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var hasRemoteFocus: Bool
    @State private var hud = ScreensaverHUD()
    @AppStorage("gallery.livePainting") private var prefersLive = false
    @State private var controlsID = UUID()
    @State private var weather: ArtWeather = .clear
    @State private var local = LocalArtWeather()
    @State private var askingForLocation = false
    @State private var flow: Image?
    @State private var maskID: String?
    @State private var unavailable = false
    @State private var imageFailed = false
    @State private var inspecting = false
    private var look: CloseLook? { CloseLook.catalog[painting.id] }
    private let loader: PaintingImageLoader

    init(painting: Painting, loader: PaintingImageLoader = .shared) {
        self.painting = painting
        self.loader = loader
    }

    private var recipe: ArtRecipe? { ArtRecipe.catalog[painting.imageName] }

    // Keep the current mask through short interruptions (Siri, Control Center
    // or the location prompt). Only the active scene spends GPU time on it.
    private var wantsMask: Bool {
        prefersLive && !reduceMotion && !imageFailed && scenePhase != .background && recipe != nil
    }

    private var wantsMotion: Bool { wantsMask && scenePhase == .active }

    private var motion: LivingArt? {
        guard wantsMask, maskID == painting.id, let recipe, let flow else { return nil }
        return LivingArt(recipe: recipe, mask: flow, weather: weather.conditions(local.conditions))
    }

    private var modeMessage: String? {
        if prefersLive && reduceMotion { return "Reduce Motion is on · Showing Original" }
        if prefersLive && unavailable { return "Live unavailable · Showing Original" }
        if wantsMotion && maskID != painting.id { return "Preparing Live…" }
        return weather == .local && wantsMotion ? local.status : nil
    }

    private func remote(_ direction: MoveCommandDirection) {
        guard !imageFailed, !askingForLocation, recipe != nil else { return }
        controlsID = UUID()
        if direction == .left || direction == .right { inspecting = false }
        switch direction {
        case .left:
            prefersLive = false
            weather = .clear
        case .right:
            prefersLive = true
        case .down where motion != nil && !inspecting:
            switch weather {
            case .clear: weather = .overcast
            case .overcast: weather = .rain
            case .rain: askingForLocation = true
            case .local: weather = .clear
            }
        default: break
        }
    }

    private func prepareMotion() async {
        flow = nil
        maskID = nil
        unavailable = false
        guard wantsMask else { return }
        guard ArtRenderer.available, let url = recipe?.maskURL,
              let loaded = await ArtRenderer.loadMask(url) else {
            if !Task.isCancelled { unavailable = true }
            return
        }
        guard !Task.isCancelled else { return }
        flow = Image(uiImage: loaded)
        maskID = painting.id
    }

    var body: some View {
        // Never read `hud` properties here. Only the overlay may depend on them,
        // so showing or hiding text leaves the artwork alone.
        ScreensaverArtwork(painting: painting, loader: loader, motion: motion,
                           detail: inspecting ? look : nil, onFailureChange: { imageFailed = $0 })
            .overlay(alignment: .bottom) {
                ScreensaverHUDView(
                    painting: painting,
                    hud: hud,
                    imageFailed: imageFailed,
                    live: motion != nil,
                    weather: recipe.map { weather.label(for: $0) } ?? "",
                    message: modeMessage,
                    detail: inspecting ? look : nil,
                    canInspect: look != nil
                )
            }
            .ignoresSafeArea()
            .accessibilityElement(children: .contain)
            .accessibilityIdentifier("painting-screensaver")
            .accessibilityLabel("\(painting.title), \(painting.artistName)")
            .accessibilityValue(inspecting ? (look?.note ?? "Close look") : (motion == nil ? "Original" : "Live"))
            .accessibilityHint("Select toggles a close look. Play/Pause shows artwork information.")
            .accessibilityAction(named: Text("Artwork information")) { hud.showInfo.toggle() }
            .task(id: controlsID) {
                hud.showControls = true
                do { try await Task.sleep(for: .seconds(5)) } catch { return }
                hud.showControls = false
            }
            .task(id: wantsMask ? painting.id : nil) { await prepareMotion() }
            .onChange(of: weather == .local, initial: true) { _, enabled in local.selectLocal(enabled) }
            .onDisappear { local.selectLocal(false) }
            .task(id: wantsMotion && motion != nil && weather == .local ? local.revision : nil) {
                if wantsMotion && motion != nil && weather == .local { await local.refresh() }
            }
            .onChange(of: painting.id) { _, _ in controlsID = UUID() }
            .onChange(of: local.status) { _, _ in controlsID = UUID() }
            .alert("Use local weather?", isPresented: $askingForLocation) {
                Button("Use Local Weather") { weather = .local; controlsID = UUID() }
                Button("Use Clear Skies", role: .cancel) { weather = .clear; controlsID = UUID() }
            } message: {
                Text("MET Norway will receive your IP address and approximate location rounded to 0.1°. Forecasts are adapted under CC BY 4.0. Other modes work offline.")
            }
            .focusable(!imageFailed)
            .focused($hasRemoteFocus)
            .defaultFocus($hasRemoteFocus, true)
            .focusEffectDisabled()
            .onChange(of: scenePhase, initial: true) { _, phase in
                hasRemoteFocus = phase == .active && !imageFailed && !askingForLocation
            }
            .onChange(of: imageFailed) { _, failed in
                hasRemoteFocus = scenePhase == .active && !failed && !askingForLocation
                if failed { inspecting = false }
            }
            .task(id: scenePhase == .active && !imageFailed && !askingForLocation) {
                guard scenePhase == .active, !imageFailed, !askingForLocation else { return }
                // See GradientScreensaverView. The location alert keeps its focus.
                for _ in 0..<15 {
                    if !hasRemoteFocus && !askingForLocation { hasRemoteFocus = true }
                    do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
                }
            }
            .onTapGesture {
                guard !imageFailed, !askingForLocation, look != nil else { return }
                inspecting.toggle()
                controlsID = UUID()
            }
            .onMoveCommand(perform: remote)
            .onPlayPauseCommand {
                hud.showInfo.toggle()
            }
            .onExitCommand {
                guard !askingForLocation else { return }
                if inspecting {
                    inspecting = false
                    controlsID = UUID()
                } else {
                    dismiss()
                }
            }
    }
}

// MARK: - Artwork

struct ScreensaverArtwork: View {
    let painting: Painting
    let loader: PaintingImageLoader
    let motion: LivingArt?
    var detail: CloseLook? = nil
    let onFailureChange: (Bool) -> Void

    var body: some View {
        let shouldFillScreen = painting.shouldFillScreen
        GeometryReader { geometry in
            ZStack {
                Color.black

                // Samsung Frame-style color-matched backdrop instead of black bars.
                if !shouldFillScreen {
                    PaintingBackdrop(imageName: painting.imageName, loader: loader)
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .clipped()
                        .accessibilityHidden(true)
                }

                // Fill for 16:9-ish images, fit for others
                PaintingImage(painting.imageName, contentMode: shouldFillScreen ? .fill : .fit,
                              targetSize: geometry.size, allowsRetry: true, loader: loader,
                              motion: motion, detail: detail, onFailureChange: onFailureChange)
                    .frame(width: geometry.size.width, height: geometry.size.height)
                    .clipped()
            }
        }
    }
}

/// A tiny bitmap that was blurred once. Stretching it over the screen is free,
/// where blurring the full screen again for every frame was not.
private struct PaintingBackdrop: View {
    let imageName: String
    let loader: PaintingImageLoader
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    /// Keeps the backdrop on screen if a memory warning empties the cache.
    @State private var rendered: UIImage?
    @State private var renderedName: String?

    var body: some View {
        let image = loader.cache.backdrop(for: imageName) ?? (renderedName == imageName ? rendered : nil)
        ZStack {
            Color.black
            if let image {
                Image(uiImage: image)
                    .resizable()
                    .aspectRatio(contentMode: .fill)
                    .transition(.opacity)
            }
        }
        .task(id: imageName) {
            let name = imageName
            let cache = loader.cache
            var backdrop = cache.backdrop(for: name)
            if backdrop == nil {
                backdrop = await Task.detached(priority: .userInitiated) { () -> UIImage? in
                    guard let image = BackdropRenderer.render(name) else { return nil }
                    cache.insertBackdrop(image, for: name)
                    return image
                }.value
            }
            guard !Task.isCancelled, backdrop != nil else { return }
            withAnimation(reduceMotion ? nil : .easeIn(duration: 0.15)) {
                rendered = backdrop
                renderedName = name
            }
        }
    }
}

nonisolated private enum BackdropRenderer {
    static let size = CGSize(width: 96, height: 54)
    static let blurRadius = 4.5
    private static let sRGB = CGColorSpace(name: CGColorSpace.sRGB)!

    /// Core Image works in linear light by default, where darkening by 0.2 turns
    /// midtones black. Working in sRGB matches SwiftUI's own filters.
    nonisolated static let backdropCIContext = CIContext(options: [
        .useSoftwareRenderer: false,
        .cacheIntermediates: false,
        .workingColorSpace: sRGB,
    ])

    static func render(_ imageName: String) -> UIImage? {
        autoreleasepool {
            guard let source = thumbnail(named: imageName), source.width > 0, source.height > 0 else { return nil }
            // Scale to cover the 16:9 canvas first, so the blur looks equally
            // strong for every painting shape.
            let scale = max(size.width / CGFloat(source.width), size.height / CGFloat(source.height))
            let canvas = CGRect(
                x: ((CGFloat(source.width) * scale - size.width) / 2).rounded(.down),
                y: ((CGFloat(source.height) * scale - size.height) / 2).rounded(.down),
                width: size.width, height: size.height
            )
            let output = CIImage(cgImage: source)
                .clampedToExtent() // Otherwise the blur darkens the screen edges.
                .transformed(by: CGAffineTransform(scaleX: scale, y: scale))
                .applyingFilter("CIGaussianBlur", parameters: [kCIInputRadiusKey: blurRadius])
                .applyingFilter("CIColorControls", parameters: [
                    kCIInputBrightnessKey: -0.2,
                    kCIInputSaturationKey: 1.2,
                ])
                .cropped(to: canvas)
            return backdropCIContext
                .createCGImage(output, from: canvas, format: .RGBA8, colorSpace: sRGB)
                .map { UIImage(cgImage: $0) }
        }
    }

    private static func thumbnail(named imageName: String) -> CGImage? {
        if let url = artworkFileURL(named: imageName, suffix: "-card") ?? artworkFileURL(named: imageName),
           let source = CGImageSourceCreateWithURL(url as CFURL, [kCGImageSourceShouldCache: false] as CFDictionary) {
            let options: [CFString: Any] = [
                kCGImageSourceCreateThumbnailFromImageAlways: true,
                kCGImageSourceCreateThumbnailWithTransform: true,
                kCGImageSourceShouldCacheImmediately: true,
                // The long side. Covers the canvas for any shape up to 3.5:1.
                kCGImageSourceThumbnailMaxPixelSize: 192,
            ]
            if let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) { return image }
        }
        return downsampleImage(named: imageName, to: size, contentMode: .fill)?.cgImage
    }
}

// MARK: - Text overlay

@MainActor @Observable
private final class ScreensaverHUD {
    var showInfo = false
    var showControls = true
    /// See `GallerySession.deinit`.
    nonisolated deinit {}
}

private struct ScreensaverHUDView: View {
    let painting: Painting
    let hud: ScreensaverHUD
    let imageFailed: Bool
    let live: Bool
    let weather: String
    let message: String?
    let detail: CloseLook?
    let canInspect: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        VStack {
            Spacer()

            if hud.showInfo {
                VStack(alignment: .leading, spacing: 13) {
                    Text("GALLERY GLOW / THE COLLECTION")
                        .font(.system(size: 16, weight: .medium))
                        .tracking(3)
                        .foregroundStyle(.white.opacity(0.8))
                    Text(painting.title)
                        .accessibilityIdentifier("painting-info-title")
                        .font(GalleryTheme.display(46))

                    Text("\(painting.artistName), \(String(painting.year))")
                        .font(.system(size: 23))
                        .foregroundStyle(.white.opacity(0.85))
                }
                .foregroundStyle(.white)
                .padding(30)
                // A predictable scrim keeps text readable even over
                // pale drawings and in either system appearance.
                .background(.black.opacity(0.78), in: RoundedRectangle(cornerRadius: 3))
                .transition(.opacity)
            }
            if (hud.showControls || hud.showInfo) && !imageFailed {
                if let detail {
                    VStack(spacing: 10) {
                        Text(detail.note)
                            .font(.system(size: 30, weight: .medium))
                            .multilineTextAlignment(.center)
                            .accessibilityIdentifier("painting-detail")
                        Text("Select for the full painting")
                            .font(.caption)
                    }
                    .foregroundStyle(.white)
                    .padding(.vertical, 18)
                    .padding(.horizontal, 32)
                    .background(.black.opacity(0.83), in: RoundedRectangle(cornerRadius: 20))
                    .frame(maxWidth: 1160)
                    .transition(.opacity)
                } else {
                    ArtModeBar(live: live, weather: weather, message: message, canInspect: canInspect)
                        .transition(.opacity)
                }
            }
        }
        .padding(.bottom, 60)
        .frame(maxWidth: .infinity)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: hud.showInfo)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: hud.showControls)
    }
}

#Preview {
    ScreensaverView(painting: PaintingData.shared.allPaintings[0])
}
