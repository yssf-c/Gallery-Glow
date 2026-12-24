//
//  ScreensaverView.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import SwiftUI
import UIKit

struct ScreensaverView: View {
    let painting: Painting
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @FocusState private var hasRemoteFocus: Bool
    @State private var showInfo = false
    @State private var showControls = true
    @AppStorage("gallery.livePainting") private var prefersLive = false
    @State private var controlsID = UUID()
    @State private var weather: ArtWeather = .clear
    @State private var local = LocalArtWeather()
    @State private var askingForLocation = false
    @State private var flow: Image?
    @State private var maskID: String?
    @State private var unavailable = false
    @State private var imageFailed = false
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    private let imageAspectRatio: CGFloat
    private let loader: PaintingImageLoader

    init(painting: Painting, loader: PaintingImageLoader = .shared) {
        self.painting = painting
        self.loader = loader
        // Resolving this up front means shouldFillScreen is
        // correct on first render instead of flipping (and re-decoding) onAppear
        self.imageAspectRatio = painting.forceFullScreen ? 16.0 / 9.0 : (painting.aspectRatio.map { CGFloat($0) } ?? getImageAspectRatio(for: painting.imageName) ?? 1.0)
    }

    // TV screen aspect ratio is 16:9 = 1.777...
    private let screenAspectRatio: CGFloat = 16.0 / 9.0
    // Tolerance for considering an image "close enough" to 16:9
    private let aspectRatioTolerance: CGFloat = 0.15

    private var shouldFillScreen: Bool {
        // Force fullscreen for specially curated paintings
        if painting.forceFullScreen {
            return true
        }
        // If image aspect ratio is close to screen aspect ratio, fill to avoid black bars
        return abs(imageAspectRatio - screenAspectRatio) / screenAspectRatio < aspectRatioTolerance
    }

    private var recipe: ArtRecipe? { ArtRecipe.catalog[painting.imageName] }

    private var wantsMotion: Bool {
        prefersLive && !reduceMotion && !imageFailed && scenePhase == .active && recipe != nil
    }

    private var motion: LivingArt? {
        guard wantsMotion, maskID == painting.id, let recipe, let flow else { return nil }
        return LivingArt(recipe: recipe, mask: flow, weather: weather.conditions(local.conditions))
    }

    private var modeMessage: String? {
        if prefersLive && reduceMotion { return "Reduce Motion is on · Showing Original" }
        if prefersLive && unavailable { return "Live unavailable · Showing Original" }
        if wantsMotion && maskID != painting.id { return "Preparing Live…" }
        return weather == .local && wantsMotion ? local.status : nil
    }

    private func remote(_ direction: MoveCommandDirection) {
        guard !imageFailed, recipe != nil else { return }
        controlsID = UUID()
        switch direction {
        case .left:
            prefersLive = false
            weather = .clear
        case .right:
            prefersLive = true
        case .down where motion != nil:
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
        guard wantsMotion else { return }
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
        GeometryReader { geometry in
            ZStack {
                // Background
                Color.black
                    .ignoresSafeArea()

                // Blurred background fill for non-fullscreen paintings
                // Creates a Samsung Frame-style color-matched backdrop instead of black bars.
                // The 50pt blur destroys all fine detail, so decode at a fraction of
                // screen size — same look, a fraction of the memory and decode time.
                if !shouldFillScreen {
                    PaintingImage(painting.imageName, contentMode: .fill, targetSize: CGSize(width: 480, height: 270), loader: loader)
                        .frame(width: geometry.size.width, height: geometry.size.height)
                        .blur(radius: 50)
                        .brightness(-0.2)
                        .saturation(1.2)
                        .clipped()
                        .ignoresSafeArea()
                        .accessibilityHidden(true)
                }

                // Painting image - fill for 16:9-ish images, fit for others
                PaintingImage(painting.imageName, contentMode: shouldFillScreen ? .fill : .fit, allowsRetry: true, loader: loader,
                              motion: motion, onFailureChange: { imageFailed = $0 })
                    .frame(width: geometry.size.width, height: geometry.size.height)
                    .clipped()

                // Info overlay — opacity derived from showInfo, no redundant state
                VStack {
                    Spacer()

                    if showInfo {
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
                    if (showControls || showInfo) && !imageFailed {
                        ArtModeBar(live: motion != nil, weather: recipe.map { weather.label(for: $0) } ?? "",
                                   message: modeMessage)
                            .transition(.opacity)
                    }
                }
                .padding(.bottom, 60)
            }
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("painting-screensaver")
        .accessibilityLabel("\(painting.title), \(painting.artistName)")
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: showInfo)
        .animation(reduceMotion ? nil : .easeInOut(duration: 0.3), value: showControls)
        .task(id: controlsID) {
            showControls = true
            do { try await Task.sleep(for: .seconds(5)) } catch { return }
            showControls = false
        }
        .task(id: wantsMotion ? painting.id : nil) { await prepareMotion() }
        .onChange(of: weather == .local, initial: true) { _, enabled in local.selectLocal(enabled) }
        .onDisappear { local.selectLocal(false) }
        .task(id: motion != nil && weather == .local ? local.revision : nil) {
            if motion != nil && weather == .local { await local.refresh() }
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
            hasRemoteFocus = phase == .active && !imageFailed
        }
        .onChange(of: imageFailed) { _, failed in
            hasRemoteFocus = scenePhase == .active && !failed
        }
        .task(id: scenePhase == .active && !imageFailed) {
            guard scenePhase == .active, !imageFailed else { return }
            // See GradientScreensaverView. The location alert keeps its focus.
            for _ in 0..<15 {
                if !hasRemoteFocus && !askingForLocation { hasRemoteFocus = true }
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
        }
        .onMoveCommand(perform: remote)
        .onPlayPauseCommand {
            showInfo.toggle()
        }
        .onExitCommand {
            dismiss()
        }
    }
}

#Preview {
    ScreensaverView(painting: PaintingData.shared.allPaintings[0])
}
