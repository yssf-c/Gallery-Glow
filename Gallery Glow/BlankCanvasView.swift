import Observation
import SwiftUI
import UIKit

/// The painting under way, shared by the gallery page and the full-screen canvas.
@MainActor @Observable
final class CanvasEasel {
    static let shared = CanvasEasel()

    @ObservationIgnored private let shelf: CanvasShelf
    private(set) var session: CanvasSession?

    init(shelf: CanvasShelf = CanvasShelf()) {
        self.shelf = shelf
        // A painting that has left the app cannot be finished.
        session = shelf.load().flatMap { StrokeFilm.url(for: $0.paintingID) == nil ? nil : $0 }
    }

    nonisolated deinit {}

    func put(_ session: CanvasSession?) {
        self.session = session
        shelf.save(session)
    }

    func change(_ edit: (inout CanvasSession) -> Void) {
        guard var changed = session else { return }
        edit(&changed)
        put(changed)
    }
}

/// Always says whose idea the order is.
private let canvasPromise = "Painted in an order we imagined, not a record of how the artist worked."

nonisolated private func clockTime(_ date: Date) -> String { date.formatted(date: .omitted, time: .shortened) }

// MARK: - Gallery page

struct BlankCanvasSection: View {
    @Environment(GallerySession.self) private var session
    let paintingOfTheDay: Painting

    var body: some View {
        let films = StrokeFilm.paintings
        if let first = films.first {
            VStack(alignment: .leading, spacing: 34) {
                GallerySectionHeading(number: "↳", title: "Blank Canvas",
                                      detail: "A painting that paints itself · Stroke by stroke", horizontalPadding: 0)
                HStack(spacing: 36) {
                    if let running = CanvasEasel.shared.session, let painting = PaintingData.shared.painting(named: running.paintingID) {
                        easelCard(painting, running)
                    } else if films.contains(paintingOfTheDay) {
                        card(.canvas(paintingOfTheDay), preview: paintingOfTheDay, tag: "Free today", title: paintingOfTheDay.title,
                             text: "Start with a bare canvas and watch today’s painting appear.")
                    }
                    card(.canvas(nil), preview: first, tag: "\(films.count) paintings", title: "Begin a new canvas",
                         text: "Turn it on early in the evening. By the end, the painting is finished.")
                }
            }
            .padding(.horizontal, 64)
        }
    }

    private func easelCard(_ painting: Painting, _ running: CanvasSession) -> some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let progress = running.progress(at: context.date)
            card(.canvas(painting), preview: painting,
                 tag: progress >= 1 ? "Finished" : running.isPaused ? "Paused" : "On the easel",
                 title: painting.title,
                 text: progress >= 1 ? "The paint is dry. Come and see it."
                    : running.isPaused ? "\(Int(progress * 100))% painted. It waits for you."
                    : "\(Int(progress * 100))% painted. Finishes at \(clockTime(running.finish)).")
        }
    }

    private func card(_ selection: GallerySession.Selection, preview: Painting, tag: String, title: String, text: String) -> some View {
        Button { session.present(selection) } label: {
            HStack(spacing: 32) {
                CanvasPreview(painting: preview)
                    .frame(width: 338, height: 190)
                    .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                VStack(alignment: .leading, spacing: 12) {
                    GalleryEyebrow(tag)
                    Text(title).font(GalleryTheme.display(32))
                        .lineLimit(2).minimumScaleFactor(0.8)
                    Text(text).font(.system(size: 22)).foregroundStyle(GalleryTheme.secondary)
                        .lineLimit(3)
                }
                Spacer(minLength: 0)
            }
            .padding(24)
            .frame(maxWidth: .infinity, alignment: .leading)
            .foregroundStyle(GalleryTheme.ink)
        }
        .buttonStyle(GalleryButtonStyle(card: true))
        .accessibilityIdentifier(selection == .canvas(nil) ? "canvas-new" : "canvas-current")
        .accessibilityLabel("Blank Canvas. \(tag). \(title). \(text)")
        .accessibilityHint(selection == .canvas(nil) ? "Choose a painting" : "Open the canvas")
    }
}

/// Bare canvas, first layers and finished painting side by side, from one small file.
private struct CanvasPreview: View {
    let painting: Painting
    @State private var image: UIImage?

    var body: some View {
        Color(red: 0.905, green: 0.880, blue: 0.825)
            .overlay {
                if let image { Image(uiImage: image).resizable().scaledToFill() }
            }
            .clipped()
            .accessibilityHidden(true)
            .task(id: painting.id) { image = await Self.load(painting.id) }
    }

    @concurrent nonisolated private static func load(_ paintingID: String) async -> UIImage? {
        guard let url = StrokeFilm.url(for: paintingID, extension: "jpg") else { return nil }
        return UIImage(contentsOfFile: url.path)?.preparingForDisplay()
    }
}

// MARK: - Full screen

/// Chooses a painting and a length, then hands over to the canvas.
struct BlankCanvasView: View {
    /// Nil offers all of them.
    let painting: Painting?
    @State private var isOnEasel: Bool

    init(painting: Painting?) {
        self.painting = painting
        _isOnEasel = State(initialValue: painting != nil && CanvasEasel.shared.session?.paintingID == painting?.id)
    }

    var body: some View {
        if isOnEasel, let running = CanvasEasel.shared.session, let work = PaintingData.shared.painting(named: running.paintingID) {
            CanvasView(painting: work, session: running) { isOnEasel = false }
        } else {
            CanvasChooser(only: painting) { work, finish in
                CanvasEasel.shared.put(CanvasSession(paintingID: work.id, start: Date(), finish: finish))
                isOnEasel = true
            }
        }
    }
}

private struct CanvasChooser: View {
    let only: Painting?
    let start: (Painting, Date) -> Void

    @Environment(\.dismiss) private var dismiss
    @FocusState private var focus: Place?
    @State private var chosen: Painting?
    @State private var last: Painting?
    @State private var now = Date()
    @State private var until: Date?

    private enum Place: Hashable { case painting(String), hour, evening, until, day, earlier, later, begin }

    init(only: Painting?, start: @escaping (Painting, Date) -> Void) {
        self.only = only
        self.start = start
        _chosen = State(initialValue: only)
    }

    var body: some View {
        Group {
            if let chosen { lengths(for: chosen) } else { paintings }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(GalleryTheme.paper)
        .foregroundStyle(GalleryTheme.ink)
        .ignoresSafeArea()
        .onExitCommand {
            if until != nil {
                until = nil
                focus = .until
            } else if only == nil, let work = chosen {
                last = work
                chosen = nil
                focus = .painting(work.id)
            } else {
                dismiss()
            }
        }
        .task {
            while !Task.isCancelled {
                now = Date()
                do { try await Task.sleep(for: .seconds(20)) } catch { return }
            }
        }
    }

    private var paintings: some View {
        VStack(alignment: .leading, spacing: 40) {
            VStack(alignment: .leading, spacing: 12) {
                GalleryEyebrow("Blank Canvas")
                Text("What shall we paint?").font(GalleryTheme.display(56))
                    .accessibilityAddTraits(.isHeader)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 36), count: 3), spacing: 36) {
                ForEach(StrokeFilm.paintings) { work in
                    Button { chosen = work; focus = .evening } label: {
                        VStack(alignment: .leading, spacing: 14) {
                            CanvasPreview(painting: work)
                                .frame(height: 250)
                                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            Text(work.title).font(GalleryTheme.display(27)).lineLimit(1).minimumScaleFactor(0.7)
                            Text("\(work.artistName) · \(String(work.year))").font(.system(size: 22))
                                .foregroundStyle(GalleryTheme.secondary).lineLimit(1)
                        }
                        .padding(18)
                    }
                    .buttonStyle(GalleryButtonStyle(card: true))
                    .focused($focus, equals: .painting(work.id))
                    .accessibilityIdentifier("canvas-\(work.id)")
                    .accessibilityLabel("\(work.title), \(work.artistName), \(String(work.year))")
                }
            }
            Text(canvasPromise).font(.system(size: 22)).foregroundStyle(GalleryTheme.secondary)
        }
        .padding(.horizontal, 100)
        .defaultFocus($focus, (last ?? StrokeFilm.paintings.first).map { .painting($0.id) })
    }

    private func lengths(for work: Painting) -> some View {
        HStack(spacing: 90) {
            VStack(alignment: .leading, spacing: 26) {
                CanvasPreview(painting: work)
                    .aspectRatio(16 / 9, contentMode: .fit)
                    .clipShape(RoundedRectangle(cornerRadius: 20, style: .continuous))
                Text(work.title).font(GalleryTheme.display(40)).lineLimit(2).minimumScaleFactor(0.8)
                Text("\(work.artistName) · \(String(work.year))").font(.system(size: 25))
                    .foregroundStyle(GalleryTheme.secondary)
                Text(canvasPromise).font(.system(size: 22)).foregroundStyle(GalleryTheme.secondary)
            }
            .frame(width: 860)
            VStack(alignment: .leading, spacing: 24) {
                Text("When should it be finished?").font(GalleryTheme.display(40))
                    .accessibilityAddTraits(.isHeader)
                    .padding(.bottom, 12)
                if let until {
                    HStack(spacing: 24) {
                        step("Earlier", "minus", .earlier, -1)
                        Text(clockTime(until)).font(GalleryTheme.display(54)).monospacedDigit()
                            .frame(maxWidth: .infinity)
                            .accessibilityLabel("Finishes at \(clockTime(until))")
                        step("Later", "plus", .later, 1)
                    }
                    Button { start(work, CanvasLength.until(until).finish(from: Date())) } label: {
                        Text("Begin").font(.system(size: 28, weight: .semibold)).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(GalleryButtonStyle(prominent: true))
                    .focused($focus, equals: .begin)
                    .onAppear { focus = .begin }
                    .accessibilityIdentifier("canvas-begin")
                } else {
                    option("In an hour", .hour, .hour, work)
                    option("This evening", .evening, .evening, work)
                    Button {
                        until = CanvasLength.suggestedTime(from: Date())
                    } label: { row("At a time you choose", "") }
                    .buttonStyle(GalleryButtonStyle())
                    .focused($focus, equals: .until)
                    .accessibilityIdentifier("canvas-until")
                    option("Take all day", .day, .day, work)
                }
                Text("You can leave and come back. The painting keeps its place.")
                    .font(.system(size: 22)).foregroundStyle(GalleryTheme.secondary)
                    .padding(.top, 8)
            }
            .frame(maxWidth: .infinity)
            .focusSection()
        }
        .padding(.horizontal, 100)
        .defaultFocus($focus, .evening)
    }

    private func option(_ title: String, _ length: CanvasLength, _ place: Place, _ work: Painting) -> some View {
        Button { start(work, length.finish(from: Date())) } label: { row(title, clockTime(length.finish(from: now))) }
            .buttonStyle(GalleryButtonStyle())
            .focused($focus, equals: place)
            .accessibilityIdentifier("canvas-\(place)")
            .accessibilityLabel("\(title), finishes at \(clockTime(length.finish(from: now)))")
            .accessibilityHint("Begin painting")
    }

    private func row(_ title: String, _ detail: String) -> some View {
        HStack {
            Text(title).font(.system(size: 28, weight: .semibold))
            Spacer()
            Text(detail).font(.system(size: 25)).monospacedDigit()
        }
    }

    private func step(_ title: String, _ symbol: String, _ place: Place, _ quarters: Int) -> some View {
        Button {
            until = until.map { CanvasLength.move($0, quarters: quarters, from: Date()) }
        } label: {
            Image(systemName: symbol).font(.system(size: 28, weight: .semibold)).frame(width: 36, height: 36)
        }
        .buttonStyle(GalleryButtonStyle())
        .focused($focus, equals: place)
        .accessibilityLabel("\(title) by a quarter of an hour")
        .accessibilityIdentifier("canvas-\(place)")
    }
}

/// The canvas itself. Everything on screen follows from the session and the clock.
private struct CanvasView: View {
    let painting: Painting
    let session: CanvasSession
    let startOver: () -> Void

    @Environment(GallerySession.self) private var gallery
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var displayScale
    @FocusState private var focused: Bool
    @State private var materials: CanvasMaterials?
    @State private var failed = false
    @State private var peek = CanvasPeek()
    @State private var controls = true
    @State private var controlsID = UUID()
    @State private var choosing = false

    var body: some View {
        ZStack {
            // A primed canvas, which is also what the painting starts as.
            Color(red: 0.905, green: 0.880, blue: 0.825)
            if let materials {
                CanvasSurface(materials: materials,
                              scene: CanvasScene(session: session, peek: peek.progress, isActive: phase == .active, reduceMotion: reduceMotion),
                              onFailure: { failed = true })
            }
            if controls && !failed {
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    CanvasCaption(painting: painting, session: session, film: materials?.film, peek: peek.progress, now: context.date)
                }
                .transition(.opacity)
            }
        }
        .ignoresSafeArea()
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("canvas-viewer")
        .accessibilityLabel("\(painting.title) by \(painting.artistName), being painted")
        .accessibilityValue(status)
        .accessibilityHint("Right looks ahead and left comes back. Play/Pause pauses. Down shows more choices.")
        .accessibilityAction(named: Text("Look ahead")) { move(.right) }
        .accessibilityAction(named: Text("Look back")) { move(.left) }
        .accessibilityAction(named: Text("More choices")) { move(.down) }
        .focusable(!failed && !choosing)
        .focused($focused)
        .defaultFocus($focused, true)
        .focusEffectDisabled()
        .onChange(of: phase, initial: true) { _, new in focused = new == .active && !failed }
        .task(id: phase == .active && !failed && !choosing) {
            guard phase == .active, !failed, !choosing else { return }
            // The gallery can still claim focus just after this appears.
            for _ in 0..<15 {
                if !focused { focused = true }
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
        }
        .task(id: failed) {
            guard materials == nil, !failed else { return }
            await load()
        }
        .task(id: controlsID) {
            do { try await Task.sleep(for: .seconds(9)) } catch { return }
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.5)) { controls = false }
        }
        .task(id: phase == .active ? session : nil) {
            // Say when it is done, once, if anyone is watching.
            let left = session.finish.timeIntervalSinceNow
            guard phase == .active, !session.isPaused, left > 0 else { return }
            do { try await Task.sleep(for: .seconds(left + 0.5)) } catch { return }
            peek.end()
            reveal()
        }
        .task(id: PeekWatch(peek: peek, session: session, isActive: phase == .active)) {
            // Looking ahead ends by itself, and the canvas quietly fades back to the present.
            guard phase == .active, let left = peek.remaining(in: session, at: Date()) else { return }
            do { try await Task.sleep(for: .seconds(left)) } catch { return }
            peek.end()
        }
        .onTapGesture {
            peek.touch(at: Date())
            toggleControls()
        }
        .onMoveCommand(perform: move)
        .onPlayPauseCommand(perform: togglePause)
        .onExitCommand {
            if peek.progress != nil {
                peek.end()
                reveal()
            } else {
                dismiss()
            }
        }
        .confirmationDialog(painting.title, isPresented: $choosing, titleVisibility: .visible) {
            if !session.isFinished(at: Date()) {
                Button("Finish it now") {
                    peek.end()
                    CanvasEasel.shared.change { $0.hurry(at: Date(), over: reduceMotion ? 40 : 15) }
                    reveal()
                }
            }
            Button("Choose another painting") {
                startOver()
                gallery.present(.canvas(nil))
            }
            Button("Start this one again", role: .destructive) {
                // Whoever may still open it may paint it again.
                CanvasEasel.shared.put(nil)
                startOver()
                gallery.present(.canvas(painting))
            }
            Button("Cancel", role: .cancel) { }
        }
        .alert("The canvas could not be opened", isPresented: $failed) {
            Button("Try again") { materials = nil }
            Button("Back to gallery", role: .cancel) { dismiss() }
        } message: {
            Text("Your place in the painting is kept.")
        }
        .onDisappear {
            // A finished painting has been seen, so the easel is free again.
            if session.isFinished(at: Date()), CanvasEasel.shared.session == session { CanvasEasel.shared.put(nil) }
        }
    }

    private var status: String {
        let progress = peek.progress ?? session.progress(at: Date())
        let done = "\(Int(progress * 100)) percent"
        if peek.progress != nil { return "Looking ahead, \(done)" }
        if session.isPaused { return "Paused, \(done)" }
        return progress >= 1 ? "Finished" : "\(done). Finishes at \(clockTime(session.finish))"
    }

    private func load() async {
        guard let device = CanvasRenderer.device else { failed = true; return }
        do {
            let loaded = try await CanvasMaterials.load(painting, width: Int(1920 * displayScale), device: device)
            try Task.checkCancellation()
            materials = loaded
        } catch is CancellationError {
            // Left before it was ready.
        } catch {
            failed = true
        }
    }

    private func move(_ direction: MoveCommandDirection) {
        guard !failed else { return }
        let now = Date()
        peek.touch(at: now)
        switch direction {
        case .right: peek.move(forward: true, in: session, at: now)
        case .left: peek.move(forward: false, in: session, at: now)
        case .down: choosing = true
        case .up: toggleControls(); return
        default: return
        }
        reveal()
    }

    private func togglePause() {
        guard !failed else { return }
        if peek.progress != nil {
            peek.end()
        } else {
            CanvasEasel.shared.change { $0.isPaused ? $0.resume(at: Date()) : $0.pause(at: Date()) }
        }
        reveal()
    }

    private func toggleControls() {
        if controls {
            withAnimation(reduceMotion ? nil : .easeOut(duration: 0.3)) { controls = false }
        } else {
            reveal()
        }
    }

    private func reveal() {
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.4)) { controls = true }
        controlsID = UUID()
    }
}

/// Everything that decides when looking ahead is over.
nonisolated private struct PeekWatch: Equatable {
    let peek: CanvasPeek
    let session: CanvasSession
    let isActive: Bool
}

private struct CanvasCaption: View {
    let painting: Painting
    let session: CanvasSession
    let film: StrokeFilm?
    let peek: Double?
    let now: Date

    var body: some View {
        let progress = session.progress(at: now), shown = peek ?? progress
        VStack(alignment: .leading, spacing: 14) {
            Spacer()
            HStack(spacing: 16) {
                if peek != nil { Label("Looking ahead to \(clockTime(session.time(at: shown, now: now)))", systemImage: "eye") }
                else if session.isPaused { Label("Paused", systemImage: "pause.fill") }
                else if progress >= 1 { Text("Finished") }
                else { Text("Finishes at \(clockTime(session.finish))") }
            }
            .font(.system(size: 24, weight: .medium))
            .accessibilityIdentifier("canvas-time")
            Text(painting.title).font(GalleryTheme.display(42))
            Text("\(painting.artistName) · \(String(painting.year))").font(.system(size: 25))
            Text(film?.activity(at: shown) ?? "Setting up the easel").font(.system(size: 29))
                .accessibilityIdentifier("canvas-activity")
            CanvasProgress(now: progress, shown: shown)
                .padding(.vertical, 8)
            HStack(spacing: 32) {
                if progress < 1 {
                    Text(peek == nil ? "→  Look ahead" : "←  →  Look around")
                    Text(peek != nil ? "Play/Pause to return" : session.isPaused ? "Play/Pause to resume" : "Play/Pause to pause")
                }
                Text(progress < 1 ? "↓  Finish now and more" : "↓  Paint another")
                Text(peek == nil ? "Back to gallery" : "Back to now")
            }
            .font(.system(size: 22, weight: .medium))
            Text(canvasPromise).font(.system(size: 22)).foregroundStyle(.white.opacity(0.8))
        }
        .foregroundStyle(.white)
        .padding(.horizontal, 100)
        .padding(.bottom, 74)
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        .background {
            LinearGradient(stops: [.init(color: .clear, location: 0.36),
                                   .init(color: .black.opacity(0.82), location: 0.70),
                                   .init(color: .black.opacity(0.92), location: 1)],
                           startPoint: .top, endPoint: .bottom)
        }
        .allowsHitTesting(false)
    }
}

/// How far the painting is, and how far ahead you are looking.
private struct CanvasProgress: View {
    let now: Double
    let shown: Double

    var body: some View {
        GeometryReader { geometry in
            let width = geometry.size.width
            ZStack(alignment: .leading) {
                Capsule().fill(.white.opacity(0.28))
                Capsule().fill(.white.opacity(0.5)).frame(width: width * shown)
                Capsule().fill(GalleryTheme.accent).frame(width: max(8, width * now))
            }
        }
        .frame(height: 8)
        .accessibilityHidden(true)
    }
}
