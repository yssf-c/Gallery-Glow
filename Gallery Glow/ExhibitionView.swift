import SwiftUI

extension Painting {
    /// Four sampled colors, from dark to light.
    var swatches: [Color] {
        let samples = Pigments.catalog[id]?.colors.compactMap { hex -> Color? in
            guard hex.count == 7, hex.first == "#", let value = UInt32(hex.dropFirst(), radix: 16)
            else { return nil }
            return Color(.sRGB, red: Double(value >> 16) / 255,
                         green: Double((value >> 8) & 255) / 255, blue: Double(value & 255) / 255)
        } ?? []
        return samples.count == 4 ? samples : [.black, .gray, .gray, .white]
    }
}

struct ExhibitionsSection: View {
    @Environment(GallerySession.self) private var session

    var body: some View {
        VStack(alignment: .leading, spacing: 34) {
            GallerySectionHeading(number: "01", title: "Exhibitions",
                                  detail: "Guided walks · One minute per painting", horizontalPadding: 0)
            HStack(spacing: 36) {
                ForEach(Exhibition.all) { exhibition in
                    Button { session.present(.exhibition(exhibition)) } label: {
                        ExhibitionCard(exhibition: exhibition)
                    }
                    .buttonStyle(GalleryButtonStyle(card: true))
                    .accessibilityIdentifier("exhibition-\(exhibition.id)")
                    .accessibilityLabel("\(exhibition.title), \(exhibition.stops.count) paintings. \(exhibition.subtitle)")
                    .accessibilityHint("Play exhibition")
                }
            }
        }
        .padding(.horizontal, 64)
    }
}

struct ExhibitionCard: View {
    let exhibition: Exhibition

    var body: some View {
        let painting = exhibition.stops[0].painting
        VStack(alignment: .leading, spacing: 18) {
            VStack(spacing: 4) {
                PaintingImage(painting.imageName, contentMode: .fill, targetSize: ImageRequest.cardSize)
                    .frame(height: 188)
                    .clipped()
                // The strip is a color score for the walk, in viewing order.
                HStack(spacing: 1) {
                    ForEach(exhibition.stops) { stop in
                        stop.painting.swatches[2]
                    }
                }
                .frame(height: 14)
            }
            .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
            HStack {
                Text(exhibition.title).font(GalleryTheme.display(28))
                    .lineLimit(1).minimumScaleFactor(0.8)
                Spacer(minLength: 6)
                Image(systemName: "play.circle").font(.system(size: 28))
            }
            Text(exhibition.subtitle).font(.system(size: 19)).foregroundStyle(GalleryTheme.secondary)
                .lineLimit(2, reservesSpace: true)
        }
        .padding(18)
        .foregroundStyle(GalleryTheme.ink)
        .background { FullScreenPrefetch(painting: painting) }
    }
}

/// One full-size painting at a time. A brief wash of sampled color covers
/// the handoff so even a 4K Apple TV doesn't need two full-size layers.
struct ExhibitionView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @FocusState private var focused: Bool
    @State private var player: ExhibitionPlayer
    @State private var showGuide = true
    @State private var controls = true
    @State private var controlsID = UUID()
    @State private var bridge: Painting?
    @State private var failed = false
    @State private var inspecting = false
    @State private var showDetailNote = true

    private var detail: CloseLook? { CloseLook.catalog[player.current.painting.id] }

    init(exhibition: Exhibition) {
        _player = State(initialValue: ExhibitionPlayer(exhibition))
    }

    private var playback: ExhibitionPlayer? {
        phase == .active && !player.paused && !failed && !inspecting ? player : nil
    }

    var body: some View {
        let stop = player.current
        ZStack {
            ScreensaverArtwork(painting: stop.painting, loader: .shared, motion: nil, detail: inspecting ? detail : nil,
                               onFailureChange: { failed = $0 })
            if let bridge {
                PigmentWash(painting: bridge)
                    .transition(.opacity)
                    .accessibilityHidden(true)
            }
            if controls && !failed {
                ExhibitionCaption(player: player, showGuide: inspecting ? showDetailNote : showGuide, detail: inspecting ? detail : nil)
                    .transition(.opacity)
            }
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("exhibition-viewer")
        .accessibilityLabel("\(player.exhibition.title), \(stop.painting.title), \(player.index + 1) of \(player.exhibition.stops.count)")
        .accessibilityValue(inspecting ? (detail?.note ?? "Close look") : (player.paused ? "Paused" : "Playing"))
        .accessibilityHint("Select toggles a close look. Left and right change paintings. Down changes the pace.")
        .accessibilityAction(named: Text("Previous painting")) { move(.left) }
        .accessibilityAction(named: Text("Next painting")) { move(.right) }
        .accessibilityAction(named: Text("Change pace")) { move(.down) }
        .focusable(!failed)
        .focused($focused)
        .defaultFocus($focused, true)
        .focusEffectDisabled()
        .onChange(of: phase, initial: true) { _, new in focused = new == .active && !failed }
        .onChange(of: failed) { _, value in focused = !value && phase == .active }
        .task(id: phase == .active && !failed) {
            guard phase == .active, !failed else { return }
            // A deferred focus update from the gallery can follow a cold
            // launch. Yield to the error alert as soon as a load fails.
            for _ in 0..<15 {
                if !focused { focused = true }
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
        }
        .onTapGesture {
            guard !failed, detail != nil else { return }
            bridge = nil
            inspecting.toggle()
            showDetailNote = true
            revealControls()
        }
        .onMoveCommand(perform: move)
        .onPlayPauseCommand {
            if inspecting {
                inspecting = false
                player.paused = false
            } else {
                player.paused.toggle()
            }
            revealControls()
        }
        .onExitCommand {
            if inspecting {
                inspecting = false
                revealControls()
            } else {
                dismiss()
            }
        }
        .task(id: controlsID) {
            do { try await Task.sleep(for: .seconds(9)) } catch { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.5)) { controls = false }
        }
        .task(id: playback) {
            guard let playback else { bridge = nil; return }
            await playInterval(playback)
        }
        .onChange(of: reduceMotion) { _, reduced in if reduced { bridge = nil } }
    }

    private func playInterval(_ state: ExhibitionPlayer) async {
        do {
            // There's no per-frame clock during the long, still part of a stop.
            try await Task.sleep(for: .seconds(state.pace.rawValue - 4))
            let upcoming = state.next.painting
            if let request = FullScreenPrefetch.request(for: upcoming) {
                _ = await PaintingImageLoader.shared.image(for: request, isPrefetch: true)
            }
            try Task.checkCancellation()
            if reduceMotion {
                try await Task.sleep(for: .seconds(4))
            } else {
                try await Task.sleep(for: .seconds(2))
                withAnimation(.easeInOut(duration: 1.4)) { bridge = upcoming }
                try await Task.sleep(for: .seconds(2))
            }
            try Task.checkCancellation()
            player.advance()
            withAnimation(reduceMotion ? nil : .easeInOut(duration: 1.4)) { bridge = nil }
            if showGuide { revealControls(afterWash: !reduceMotion) }
        } catch { /* The remote, a new presentation or the scene cancelled the interval. */ }
    }

    private func revealControls(afterWash: Bool = false) {
        let fade = Animation.easeInOut(duration: 0.4).delay(afterWash ? 0.85 : 0)
        withAnimation(reduceMotion ? nil : fade) { controls = true }
        controlsID = UUID()
    }

    private func move(_ direction: MoveCommandDirection) {
        guard !failed else { return }
        switch direction {
        case .left: inspecting = false; bridge = nil; player.back()
        case .right: inspecting = false; bridge = nil; player.advance()
        case .up:
            if inspecting { showDetailNote = !controls || !showDetailNote }
            else { showGuide = !controls || !showGuide }
        case .down: bridge = nil; player.changePace()
        default: return
        }
        revealControls()
    }
}

private struct PigmentWash: View {
    let painting: Painting

    var body: some View {
        let colors = painting.swatches
        LinearGradient(colors: [colors[0], colors[1], colors[3]], startPoint: .bottomLeading,
                       endPoint: .topTrailing)
            .overlay {
                EllipticalGradient(colors: [colors[2], colors[2].opacity(0)],
                                   center: UnitPoint(x: 0.30, y: 0.36), endRadiusFraction: 0.68)
            }
    }
}

private struct ExhibitionCaption: View {
    let player: ExhibitionPlayer
    let showGuide: Bool
    let detail: CloseLook?

    var body: some View {
        let stop = player.current
        VStack(alignment: .leading, spacing: 14) {
            Spacer()
            HStack(spacing: 16) {
                Text(player.exhibition.title)
                Text("\(player.index + 1) / \(player.exhibition.stops.count)").monospacedDigit()
                if detail != nil { Label("Close look", systemImage: "magnifyingglass") }
                else if player.paused { Label("Paused", systemImage: "pause.fill") }
            }
            .font(.system(size: 24, weight: .medium))
            .accessibilityIdentifier("exhibition-position")
            if showGuide {
                Text(stop.painting.title).font(GalleryTheme.display(42))
                    .accessibilityIdentifier("exhibition-title")
                Text("\(stop.painting.artistName) · \(String(stop.painting.year))").font(.system(size: 25))
                Text(detail?.note ?? stop.note).font(.system(size: 29)).frame(maxWidth: 1150, alignment: .leading)
                    .accessibilityIdentifier("exhibition-note")
            }
            HStack(spacing: 32) {
                Text("←  Previous     Next  →")
                Text(showGuide ? "↑  Hide notes" : "↑  Show notes")
                Text("↓  \(player.pace.label)")
                Text(detail != nil ? "Select for full painting" : "Select for a closer look")
                Text(player.paused || detail != nil ? "Play/Pause to resume" : "Play/Pause to pause")
                Text(detail == nil ? "Back to gallery" : "Back to full painting")
            }
            .font(.system(size: 22, weight: .medium))
            .padding(.top, 16)
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 100)
        .padding(.bottom, 74)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        .background {
            LinearGradient(stops: [.init(color: .clear, location: 0.40),
                                   .init(color: .black.opacity(0.82), location: 0.72),
                                   .init(color: .black.opacity(0.92), location: 1)],
                           startPoint: .top, endPoint: .bottom)
        }
        .allowsHitTesting(false)
    }
}
