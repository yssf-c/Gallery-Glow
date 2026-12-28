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
                    let running = CanvasEasel.shared.session
                    let work = running.flatMap { PaintingData.shared.painting(named: $0.paintingID) }
                    let isTodayFree = films.contains(paintingOfTheDay) && work != paintingOfTheDay
                    if let running, let work { easelCard(work, running) }
                    // Without the pass, today’s painting is the only one to begin, so an
                    // older one on the easel must not hide it.
                    let isLocked = !session.purchases.isUnlocked && session.purchases.entitlement != .checking
                    if isTodayFree, work == nil || isLocked {
                        card(.canvas(paintingOfTheDay), preview: paintingOfTheDay, id: "canvas-today", tag: "Free today", title: paintingOfTheDay.title,
                             text: "Start with a bare canvas and watch today’s painting appear.")
                    }
                    if work == nil || !isTodayFree || !isLocked {
                        card(.canvas(nil), preview: first, id: "canvas-new", tag: "\(films.count) paintings", title: "Begin a new canvas",
                             text: "Turn it on early in the evening. By the end, the painting is finished.")
                    }
                }
            }
            .padding(.horizontal, 64)
        }
    }

    private func easelCard(_ painting: Painting, _ running: CanvasSession) -> some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            let progress = running.progress(at: context.date)
            card(.canvas(painting), preview: painting, id: "canvas-current",
                 tag: progress >= 1 ? "Finished" : running.isPaused ? "Paused" : "On the easel",
                 title: painting.title,
                 text: progress >= 1 ? "The paint is dry. Come and see it."
                    : running.isPaused ? "\(Int(progress * 100))% painted. It waits for you."
                    : "\(Int(progress * 100))% painted. Finishes at \(clockTime(running.finish)).")
        }
    }

    private func card(_ selection: GallerySession.Selection, preview: Painting, id: String, tag: String, title: String, text: String) -> some View {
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
        .accessibilityIdentifier(id)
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
    @Environment(GallerySession.self) private var gallery
    @State private var isOnEasel: Bool
    /// The painting on the easel, when it is about to begin again. It stays there until then.
    @State private var again: Painting?

    init(painting: Painting?) {
        self.painting = painting
        _isOnEasel = State(initialValue: painting != nil && CanvasEasel.shared.session?.paintingID == painting?.id)
    }

    var body: some View {
        if isOnEasel, let running = CanvasEasel.shared.session, let work = PaintingData.shared.painting(named: running.paintingID) {
            CanvasView(painting: work, session: running) { painting in
                again = painting
                isOnEasel = false
            }
        } else {
            CanvasChooser(only: again ?? painting, startsAgain: again != nil) { work, finish in
                CanvasEasel.shared.put(CanvasSession(paintingID: work.id, start: Date(), finish: finish))
                again = nil
                if painting == nil {
                    // From here on this is a viewing of that painting, which a refund doesn't interrupt.
                    gallery.present(.canvas(work))
                } else {
                    isOnEasel = true
                }
            }
        }
    }
}

private struct CanvasChooser: View {
    let only: Painting?
    /// Someone already asked for the painting on the easel to begin again.
    let startsAgain: Bool
    let start: (Painting, Date) -> Void

    @Environment(GallerySession.self) private var gallery
    @Environment(\.dismiss) private var dismiss
    @Environment(\.dynamicTypeSize) private var textSize
    @Environment(\.scenePhase) private var phase
    @FocusState private var focus: Place?
    @State private var chosen: Painting?
    @State private var last: Painting?
    @State private var now = Date()
    @State private var until: Date?
    /// The length waiting for permission to replace what is on the easel.
    @State private var asking: CanvasLength?

    private enum Place: Hashable { case painting(String), hour, evening, until, day, earlier, later, begin }

    init(only: Painting?, startsAgain: Bool, start: @escaping (Painting, Date) -> Void) {
        self.only = only
        self.startsAgain = startsAgain
        self.start = start
        _chosen = State(initialValue: only)
    }

    var body: some View {
        // Everything fits at the usual text size. Larger text scrolls with the focus.
        ScrollView {
            Group {
                if let chosen { lengths(for: chosen) } else { paintings }
            }
            .padding(.horizontal, 100)
            .padding(.vertical, 50)
            .frame(maxWidth: .infinity, minHeight: 1080)
        }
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
        .onChange(of: phase) { now = Date() }
        .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in now = Date() }
        .onAppear { gallery.canvasIs(.choosing) }
        .confirmationDialog(replacing.title, isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } }),
                            titleVisibility: .visible, presenting: asking) { length in
            Button("Start “\(chosen?.title ?? "")”", role: .destructive) { begin(length, isAllowed: true) }
            Button("Keep “\(replacing.old)”", role: .cancel) { }
        } message: { _ in
            Text(replacing.message)
        }
    }

    /// Only one painting fits on the easel, so another never takes its place unasked.
    private func begin(_ length: CanvasLength, isAllowed: Bool = false) {
        guard let chosen else { return }
        guard isAllowed || startsAgain || CanvasEasel.shared.session == nil else { asking = length; return }
        start(chosen, length.finish(from: Date()))
    }

    private var replacing: (title: String, old: String, message: String) {
        guard let running = CanvasEasel.shared.session else { return ("", "", "") }
        let old = PaintingData.shared.painting(named: running.paintingID)?.title ?? "the painting"
        let progress = running.progress(at: now)
        return (running.paintingID == chosen?.id ? "Start this painting again?" : "Replace the painting on the easel?", old,
                progress >= 1 ? "“\(old)” is finished and waiting to be seen."
                    : "“\(old)” is \(Int(progress * 100))% painted. Only one painting fits on the easel.")
    }

    private var paintings: some View {
        // On a 1080-point screen: 106 for the title, twice 330 for the cards, 26 for the
        // last line and 104 between them. That leaves 92 above and below.
        VStack(alignment: .leading, spacing: 34) {
            VStack(alignment: .leading, spacing: 10) {
                GalleryEyebrow("Blank Canvas")
                Text("What shall we paint?").font(GalleryTheme.display(56))
                    .accessibilityAddTraits(.isHeader)
            }
            LazyVGrid(columns: Array(repeating: GridItem(.flexible(), spacing: 32), count: 4), spacing: 36) {
                ForEach(StrokeFilm.paintings) { work in
                    Button { chosen = work; focus = .evening } label: {
                        VStack(alignment: .leading, spacing: 12) {
                            CanvasPreview(painting: work)
                                .aspectRatio(16 / 9, contentMode: .fit)
                                .clipShape(RoundedRectangle(cornerRadius: 16, style: .continuous))
                            Text(work.title).font(GalleryTheme.display(27))
                                .lineLimit(textSize.isAccessibilitySize ? 2 : 1).minimumScaleFactor(0.7)
                            Text("\(work.artistName) · \(String(work.year))").font(.system(size: 22))
                                .foregroundStyle(GalleryTheme.secondary).lineLimit(1)
                        }
                        .padding(16)
                    }
                    .buttonStyle(GalleryButtonStyle(card: true))
                    .focused($focus, equals: .painting(work.id))
                    .accessibilityIdentifier("canvas-\(work.id)")
                    .accessibilityLabel("\(work.title), \(work.artistName), \(String(work.year))")
                }
            }
            Text(canvasPromise).font(.system(size: 22)).foregroundStyle(GalleryTheme.secondary)
        }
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
                    // The clock goes on while someone thinks about it.
                    let finish = clockTime(CanvasLength.until(until).finish(from: now))
                    HStack(spacing: 24) {
                        step("Earlier", "minus", .earlier, -1)
                        Text(finish).font(GalleryTheme.display(54)).monospacedDigit()
                            .frame(maxWidth: .infinity)
                            .accessibilityLabel("Finishes at \(finish)")
                        step("Later", "plus", .later, 1)
                    }
                    Button { begin(.until(until)) } label: {
                        Text("Begin").font(.system(size: 28, weight: .semibold)).frame(maxWidth: .infinity)
                    }
                    .buttonStyle(GalleryButtonStyle(prominent: true))
                    .focused($focus, equals: .begin)
                    .onAppear { focus = .begin }
                    .accessibilityIdentifier("canvas-begin")
                } else {
                    option("In an hour", .hour, .hour)
                    option("This evening", .evening, .evening)
                    Button {
                        until = CanvasLength.suggestedTime(from: Date())
                    } label: { row("At a time you choose", "") }
                    .buttonStyle(GalleryButtonStyle())
                    .focused($focus, equals: .until)
                    .accessibilityIdentifier("canvas-until")
                    option("Take all day", .day, .day)
                }
                Text("You can leave and come back. The painting keeps its place.")
                    .font(.system(size: 22)).foregroundStyle(GalleryTheme.secondary)
                    .padding(.top, 8)
            }
            .frame(maxWidth: .infinity)
            .focusSection()
        }
        .defaultFocus($focus, .evening)
    }

    private func option(_ title: String, _ length: CanvasLength, _ place: Place) -> some View {
        Button { begin(length) } label: { row(title, clockTime(length.finish(from: now))) }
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
    /// Shows the chooser again, for this painting or for any. The easel keeps this one meanwhile.
    let choose: (Painting?) -> Void

    @Environment(GallerySession.self) private var gallery
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityVoiceOverEnabled) private var voiceOver
    @FocusState private var focused: Bool
    @State private var materials: CanvasMaterials?
    @State private var failed = false
    @State private var peek = CanvasPeek()
    @State private var controls = true
    @State private var controlsID = UUID()
    @State private var choosing = false
    /// What has been drawn. Nil until the GPU has drawn something.
    @State private var showing: CanvasShowing?
    @State private var startsAgain = false
    @State private var clockRevision = 0
    /// When VoiceOver last heard how far the painting is.
    @State private var spoken = Date()

    // In three parts, which the compiler checks far faster than one long chain.
    private var picture: some View {
        ZStack {
            // A primed canvas, which is also what the painting starts as.
            Color(red: 0.905, green: 0.880, blue: 0.825)
            if let materials {
                CanvasSurface(materials: materials,
                              scene: CanvasScene(session: session, peek: peek.progress, isActive: phase == .active, reduceMotion: reduceMotion, clockRevision: clockRevision),
                              onShow: { showing = $0 },
                              onFailure: { failed = true; release() })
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
        .accessibilityLabel("\(painting.title) by \(painting.artistName)")
        .accessibilityValue(status)
        .accessibilityHint(peek.progress != nil ? "Play/Pause or Back returns to now."
                           : "Right looks ahead. Play/Pause \(session.isPaused ? "goes on" : "pauses"). Down shows more choices.")
        .accessibilityAction(named: Text(peek.progress != nil ? "Return to now" : session.isPaused ? "Go on" : "Pause")) { togglePause() }
        .accessibilityAction(named: Text("Look ahead")) { move(.right) }
        .accessibilityAction(named: Text("Look back")) { move(.left) }
        .accessibilityAction(named: Text("More choices")) { move(.down) }
    }

    private var attended: some View {
        picture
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
            .onChange(of: session.isPaused || failed, initial: true) { _, resting in
                gallery.canvasIs(resting ? .paused : .painting)
            }
            .onChange(of: phase) { _, new in
                // Out of sight, the clock is all it takes to paint this again.
                if new == .background { release() }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in
                // Looking ahead takes a second canvas.
                if phase == .active { peek.end() } else { release() }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in
                clockRevision += 1
            }
            .task(id: phase == .active && !failed) {
                guard phase == .active, materials == nil, !failed else { return }
                await load()
            }
            .task(id: voiceOver && phase == .active) {
                // The caption keeps its own time, but it hides, and this one is read aloud.
                guard voiceOver, phase == .active else { return }
                while !Task.isCancelled {
                    spoken = Date()
                    do { try await Task.sleep(for: .seconds(5)) } catch { return }
                }
            }
    }

    var body: some View {
        attended
            .task(id: controlsID) {
                do { try await Task.sleep(for: .seconds(9)) } catch { return }
                withAnimation(reduceMotion ? nil : .easeOut(duration: 0.5)) { controls = false }
            }
            .task(id: FinishWatch(session: session, isActive: phase == .active, clockRevision: clockRevision)) {
                // Say when it is done, once, or on coming back to it. Asking the clock every
                // minute also gets it right when someone sets the clock.
                guard phase == .active, !session.isPaused else { return }
                while !session.isFinished(at: Date()) {
                    let left = max(0, session.finish.timeIntervalSinceNow)
                    do { try await Task.sleep(for: .seconds(min(left + 0.5, 60))) } catch { return }
                }
                peek.end()
                reveal()
            }
            .task(id: PeekWatch(peek: peek, session: session, isActive: phase == .active, clockRevision: clockRevision)) {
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
                    choose(nil)
                    gallery.present(.canvas(nil))
                }
                if gallery.canBegin(painting) {
                    Button("Start this one again", role: .destructive) {
                        startsAgain = true
                        choose(painting)
                    }
                }
                Button("Cancel", role: .cancel) { }
            }
            .alert("The canvas could not be opened", isPresented: $failed) {
                Button("Try again") { }
                Button("Back to gallery", role: .cancel) { dismiss() }
            } message: {
                Text("Your place in the painting is kept.")
            }
            .onDisappear {
                // A finished painting that the display has shown leaves the easel. In doubt, as
                // with the television off, it stays. If it is to start again, it waits until the new one begins.
                if showing == .seen, !startsAgain, session.isFinished(at: Date()),
                   CanvasEasel.shared.session == session { CanvasEasel.shared.put(nil) }
            }
    }

    private var status: String {
        guard showing != nil else { return "Setting up the easel" }
        let progress = peek.progress ?? session.progress(at: voiceOver ? spoken : Date())
        let done = "\(Int(progress * 100)) percent"
        if peek.progress != nil { return "Looking ahead, \(done)" }
        if session.isPaused { return "Paused, \(done)" }
        if progress >= 1 { return showing == .painting ? "The last touches" : "Finished" }
        return "\(done). Finishes at \(clockTime(session.finish))"
    }

    private func release() {
        materials = nil
        showing = nil
        peek.end()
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
            // A load that was left behind has nothing to say about the next one.
            if !Task.isCancelled { failed = true }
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
        spoken = Date()
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.4)) { controls = true }
        controlsID = UUID()
    }
}

/// Everything that decides when the painting is done.
nonisolated private struct FinishWatch: Equatable {
    let session: CanvasSession
    let isActive: Bool
    let clockRevision: Int
}

/// Everything that decides when looking ahead is over.
nonisolated private struct PeekWatch: Equatable {
    let peek: CanvasPeek
    let session: CanvasSession
    let isActive: Bool
    let clockRevision: Int
}

private struct CanvasCaption: View {
    let painting: Painting
    let session: CanvasSession
    let film: StrokeFilm?
    let peek: Double?
    let now: Date
    /// How far the darkening reaches above the text.
    private static let shade: CGFloat = 220

    var body: some View {
        let progress = session.progress(at: now), shown = peek ?? progress
        VStack(alignment: .leading, spacing: 14) {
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
        .padding(.top, Self.shade)
        .padding(.bottom, 74)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background {
            // Dark enough behind every line, however many the text needs.
            VStack(spacing: 0) {
                LinearGradient(colors: [.clear, .black.opacity(0.82)], startPoint: .top, endPoint: .bottom).frame(height: Self.shade)
                LinearGradient(colors: [.black.opacity(0.82), .black.opacity(0.92)], startPoint: .top, endPoint: .bottom)
            }
        }
        .frame(maxHeight: .infinity, alignment: .bottom)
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
