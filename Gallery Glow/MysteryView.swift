import SwiftUI
import UIKit

/// Details found so far. They stay on this device and only decide what comes next.
nonisolated private struct FoundDetails: RawRepresentable, Equatable {
    static let key = "gallery.casebook.found"
    var ids: Set<String>

    init(ids: Set<String> = []) { self.ids = ids }
    init(rawValue: String) { ids = Set(rawValue.split(separator: ",").map(String.init)) }
    var rawValue: String { ids.sorted().joined(separator: ",") }
}

// MARK: - On the home screen

struct MysterySection: View {
    @Environment(GallerySession.self) private var session
    @AppStorage(FoundDetails.key) private var found = FoundDetails()
    let paintingOfTheDay: Painting

    var body: some View {
        let all = Casebook.all
        VStack(alignment: .leading, spacing: 34) {
            GallerySectionHeading(number: "↳", title: "Where is this?",
                                  detail: "One small piece · One place to find", horizontalPadding: 0)
            HStack(spacing: 36) {
                if let today = Casebook.today(), today.onlyPainting == paintingOfTheDay.id {
                    let isFound = today.mysteries.allSatisfy { found.ids.contains($0.id) }
                    card(today, piece: today.mysteries[0], tag: isFound ? "Free today · Found" : "Free today",
                         text: "It’s somewhere in \(paintingOfTheDay.title).")
                }
                if let next = all.next(after: nil, solved: all.remembered(found.ids)) {
                    let count = all.mysteries.filter { found.ids.contains($0.id) }.count
                    card(all, piece: next, tag: count == 0 ? "\(all.mysteries.count) details" : "\(count) of \(all.mysteries.count) found",
                         text: "Find the painting first. Then find the place.")
                }
            }
        }
        .padding(.horizontal, 64)
    }

    private func card(_ casebook: Casebook, piece: Mystery, tag: String, text: String) -> some View {
        Button { session.present(.casebook(casebook)) } label: {
            HStack(spacing: 32) {
                MysteryPiece(mystery: piece)
                    .frame(width: 190, height: 190)
                    .overlay { Circle().strokeBorder(GalleryTheme.ink, lineWidth: 4).padding(-9) }
                    .padding(9)
                VStack(alignment: .leading, spacing: 12) {
                    GalleryEyebrow(tag)
                    Text(casebook.title).font(GalleryTheme.display(34))
                        .lineLimit(1).minimumScaleFactor(0.8)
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
        .accessibilityIdentifier("casebook-\(casebook.id)")
        .accessibilityLabel("\(casebook.title). \(tag). \(text)")
        .accessibilityHint("Play Where is this?")
    }
}

// MARK: - The game

/// One small piece of a painting in a loupe. Choose the painting it came from,
/// then carry the loupe to the same place in the whole work.
struct MysteryView: View {
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage(FoundDetails.key) private var found = FoundDetails()
    @FocusState private var focus: Place?
    @State private var round: MysteryRound?
    @State private var grid = LoupeGrid(aspect: 1)
    @State private var message = ""
    /// After the piece is found, the loupe comes back as soon as it is moved.
    @State private var isLooking = false

    private enum Place: Hashable { case painting(String), canvas }
    let casebook: Casebook

    var body: some View {
        ZStack {
            MysteryWall(painting: round?.phase == .painting ? nil : round?.mystery.work)
            if let round, let work = round.mystery.work {
                HStack(alignment: .center, spacing: 60) {
                    MysteryPanel(round: round, work: work, message: message)
                        .frame(width: 480)
                    if round.phase == .painting {
                        lineup(round)
                    } else {
                        canvas(round, work: work)
                    }
                }
                .padding(.horizontal, 84)
                .padding(.top, 56)
                .padding(.bottom, 104)
                commands(round)
            }
        }
        .ignoresSafeArea()
        .foregroundStyle(.white)
        .accessibilityElement(children: .contain)
        .accessibilityIdentifier("casebook-viewer")
        .onPlayPauseCommand(perform: hint)
        .onExitCommand { dismiss() }
        .onAppear {
            guard round == nil else { return }
            found.ids = casebook.remembered(found.ids)
            if let first = casebook.next(after: nil, solved: found.ids) ?? casebook.mysteries.first { open(first) }
        }
        .task(id: FocusRequest(isActive: scenePhase == .active, mystery: round?.mystery.id, onCanvas: round?.phase != .painting)) {
            guard scenePhase == .active, let round else { return }
            let place = round.phase == .painting ? Place.painting(round.mystery.lineup[0]) : .canvas
            // The gallery behind can take focus back once after a launch, and
            // the canvas only exists after the wall has gone.
            for _ in 0..<10 {
                // Someone may already be moving between the paintings.
                let isInPlace = round.phase == .painting ? focus != nil && focus != .canvas : focus == .canvas
                if !isInPlace { focus = place }
                do { try await Task.sleep(for: .milliseconds(100)) } catch { return }
            }
        }
    }

    private struct FocusRequest: Equatable {
        let isActive: Bool
        let mystery: String?
        let onCanvas: Bool
    }

    // MARK: The wall of six

    private func lineup(_ round: MysteryRound) -> some View {
        let columns = Array(repeating: GridItem(.flexible(), spacing: 40, alignment: .bottom), count: 3)
        return LazyVGrid(columns: columns, spacing: 44) {
            ForEach(round.mystery.lineup, id: \.self) { name in
                if let painting = PaintingData.shared.painting(named: name) {
                    let isRuledOut = round.ruledOut.contains(name)
                    Button { choose(painting) } label: {
                        MysteryChoice(painting: painting, isFocused: focus == .painting(name), isRuledOut: isRuledOut)
                    }
                    .buttonStyle(GalleryArtworkButtonStyle())
                    .focused($focus, equals: .painting(name))
                    .accessibilityIdentifier("casebook-choice-\(name)")
                    .accessibilityLabel("\(painting.title), \(painting.artistName)")
                    .accessibilityValue(isRuledOut ? "Ruled out" : "")
                    .accessibilityHint("Choose this painting")
                }
            }
        }
        .focusSection()
    }

    private func choose(_ painting: Painting) {
        guard var next = round, !next.ruledOut.contains(painting.id) else { return }
        let isRight = next.choose(painting.id)
        message = isRight ? "Yes. Now find the place." : "It isn’t in \(painting.title)."
        update(next)
    }

    // MARK: The painting and the loupe

    private func canvas(_ round: MysteryRound, work: Painting) -> some View {
        MysteryCanvas(round: round, work: work, x: grid.x, y: grid.y, isLoupeVisible: round.phase == .spot || isLooking)
            .focusable()
            .focused($focus, equals: .canvas)
            .focusEffectDisabled()
            .onMoveCommand(perform: move)
            .onTapGesture(perform: select)
            .accessibilityElement(children: .ignore)
            .accessibilityIdentifier("casebook-canvas")
            .accessibilityLabel(work.title)
            .accessibilityValue(round.phase == .found ? "Found. \(round.mystery.title)" : "Loupe at the \(grid.place)")
            .accessibilityHint(round.phase == .found ? "Select continues" : "Swipe to move the loupe. Select checks the place.")
            .accessibilityAction { select() }
            .accessibilityAction(named: Text("Move left")) { move(.left) }
            .accessibilityAction(named: Text("Move right")) { move(.right) }
            .accessibilityAction(named: Text("Move up")) { move(.up) }
            .accessibilityAction(named: Text("Move down")) { move(.down) }
            .accessibilityAction(named: Text(round.hintLabel), hint)
    }

    private func move(_ command: MoveCommandDirection) {
        let direction: Mystery.Direction
        switch command {
        case .left: direction = .left
        case .right: direction = .right
        case .up: direction = .up
        case .down: direction = .down
        @unknown default: return
        }
        withAnimation(reduceMotion ? nil : .easeOut(duration: 0.16)) {
            grid.move(direction)
            isLooking = true
        }
    }

    private func select() {
        guard var next = round else { return }
        guard next.phase == .spot else {
            if let more = casebook.next(after: next.mystery.id, solved: found.ids) { open(more) } else { dismiss() }
            return
        }
        guard let answer = next.point(x: grid.x, y: grid.y, aspect: next.mystery.aspect) else { return }
        message = answer.message
        update(next)
    }

    // MARK: Moving on

    private func hint() {
        guard var next = round, next.phase != .found else { return }
        let before = next.phase
        next.hint()
        if before == .painting, next.phase == .spot {
            message = "It’s in \(next.mystery.work?.title ?? "this one"). Now find the place."
        } else if next.isLit {
            message = "It’s somewhere in the light."
        } else if next.phase == .painting, next.step == 2 {
            message = "It’s one of these three."
        } else {
            message = ""
        }
        update(next)
    }

    private func update(_ next: MysteryRound) {
        let isNewlyFound = next.phase == .found && round?.phase != .found
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.45)) {
            round = next
            if isNewlyFound { isLooking = false }
        }
        if isNewlyFound { found.ids.insert(next.mystery.id) }
    }

    private func open(_ mystery: Mystery) {
        focus = nil
        message = ""
        isLooking = false
        grid = LoupeGrid(aspect: mystery.aspect)
        withAnimation(reduceMotion ? nil : .easeInOut(duration: 0.45)) {
            round = MysteryRound(mystery, paintingIsKnown: casebook.onlyPainting != nil)
        }
    }

    /// The same quiet line of remote commands as the exhibitions.
    private func commands(_ round: MysteryRound) -> some View {
        let isLast = casebook.next(after: round.mystery.id, solved: found.ids) == nil
        return HStack(spacing: 32) {
            switch round.phase {
            case .painting:
                Text("Select the painting")
                Text("Play/Pause: \(round.hintLabel)")
            case .spot:
                Text("←  ↑  ↓  →  Move the loupe")
                Text("Select to check")
                Text("Play/Pause: \(round.hintLabel)")
            case .found:
                Text(isLast ? "Select to finish" : "Select for the next piece")
                Text("←  ↑  ↓  →  Keep looking")
            }
            Text("Back to gallery")
        }
        .font(.system(size: 22, weight: .medium))
        .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .bottomLeading)
        .padding(.horizontal, 84)
        .padding(.bottom, 52)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }
}

private extension Mystery {
    /// Cases are checked against the catalog, which has the ratio of every work.
    var aspect: Double { work?.aspectRatio ?? 16.0 / 9 }
}

/// A dark wall in the deepest color of the painting that hangs on it.
private struct MysteryWall: View {
    let painting: Painting?

    var body: some View {
        ZStack {
            Color(red: 0.105, green: 0.1, blue: 0.09)
            if let painting {
                painting.swatches[0].overlay(Color.black.opacity(0.38)).transition(.opacity)
            }
        }
        .accessibilityHidden(true)
    }
}

/// The piece and the words, always in the same place on the left.
private struct MysteryPanel: View {
    let round: MysteryRound
    let work: Painting
    let message: String

    var body: some View {
        let mystery = round.mystery
        VStack(alignment: .leading, spacing: 20) {
            if round.phase == .found {
                Text(mystery.title).font(GalleryTheme.display(40)).tracking(-1)
                    .accessibilityAddTraits(.isHeader)
                    .accessibilityIdentifier("casebook-found")
                Text("\(work.title), \(work.artistName). \(round.summary)")
                    .font(.system(size: 21)).opacity(0.75)
                Text(mystery.found).font(.system(size: 27)).lineSpacing(3)
                    .accessibilityIdentifier("casebook-note")
                MysteryAside(text: mystery.then)
                if let way = mystery.way {
                    (Text("\(way.title). ").bold() + Text(way.note))
                        .font(.system(size: 21)).opacity(0.75)
                }
            } else {
                let size: CGFloat = round.phase == .painting ? 380 : 300
                MysteryPiece(mystery: mystery)
                    .frame(width: size, height: size)
                    .overlay { Circle().strokeBorder(.white, lineWidth: 5).padding(-12) }
                    .padding(12)
                    .accessibilityElement(children: .ignore)
                    .accessibilityLabel("In the loupe: \(mystery.looks)")
                    .accessibilityIdentifier("casebook-piece")
                Text(mystery.clue).font(GalleryTheme.display(34)).tracking(-0.5)
                    .accessibilityIdentifier("casebook-clue")
                if let hint = round.hintText { MysteryAside(text: hint) }
                // Room for two lines, so the piece never jumps when an answer appears.
                Text(message).font(.system(size: 25)).lineLimit(3, reservesSpace: true).opacity(0.85)
                    .accessibilityIdentifier("casebook-message")
            }
        }
        .fixedSize(horizontal: false, vertical: true)
        .frame(maxWidth: .infinity, alignment: .leading)
        .onChange(of: message) { _, text in
            if !text.isEmpty { AccessibilityNotification.Announcement(text).post() }
        }
        .onChange(of: round.hintText) { _, text in
            if let text { AccessibilityNotification.Announcement(text).post() }
        }
        .onChange(of: round.phase) { _, phase in
            if phase == .found { AccessibilityNotification.Announcement("\(mystery.title). \(mystery.found)").post() }
        }
    }
}

/// A line beside a gold rule: a hint, or something to try next.
private struct MysteryAside: View {
    let text: String
    var body: some View {
        Text(text).font(.system(size: 26)).lineSpacing(2)
            .padding(.leading, 20)
            .overlay(alignment: .leading) { Rectangle().fill(GalleryTheme.accent).frame(width: 4) }
    }
}

private struct MysteryChoice: View {
    let painting: Painting
    let isFocused: Bool
    let isRuledOut: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            PaintingImage(painting.imageName, contentMode: .fit, targetSize: ImageRequest.cardSize, decodeMode: .fill)
                .aspectRatio(painting.aspectRatio.map { CGFloat($0) } ?? 1.6, contentMode: .fit)
                .overlay {
                    Rectangle().strokeBorder(isFocused ? GalleryTheme.accent : .clear, lineWidth: 5).padding(-11)
                }
            VStack(alignment: .leading, spacing: 4) {
                Text(painting.title).font(.system(size: 21, weight: .semibold)).lineLimit(1).minimumScaleFactor(0.8)
                Text(painting.artistName).font(.system(size: 18)).opacity(0.75).lineLimit(1)
            }
        }
        .saturation(isRuledOut ? 0 : 1)
        .opacity(isRuledOut ? 0.25 : 1)
    }
}

/// The whole painting, never cropped, because every place is measured on all of it.
private struct MysteryCanvas: View {
    let round: MysteryRound
    let work: Painting
    let x: Double
    let y: Double
    let isLoupeVisible: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private static let loupe: CGFloat = 250

    var body: some View {
        GeometryReader { geometry in
            let mystery = round.mystery
            let width = min(geometry.size.width, geometry.size.height * mystery.aspect)
            let size = CGSize(width: width, height: width / mystery.aspect)
            ZStack(alignment: .topLeading) {
                artwork
                    .frame(width: size.width, height: size.height)
                if round.isLit { light(on: size) }
                if round.phase == .found {
                    ring(diameter: size.width * mystery.r * 2)
                        .position(x: size.width * mystery.x, y: size.height * mystery.y)
                        .transition(reduceMotion ? AnyTransition.identity : AnyTransition.scale(scale: 1.4).combined(with: .opacity))
                }
                if isLoupeVisible { glass(on: size) }
            }
            .frame(width: size.width, height: size.height, alignment: .topLeading)
            .position(x: geometry.size.width / 2, y: geometry.size.height / 2)
        }
    }

    /// The canvas and the loupe ask for the same bitmap, so it is decoded once.
    private var artwork: some View {
        PaintingImage(work.imageName, contentMode: .fit, targetSize: CGSize(width: 3840, height: 2160),
                      targetScale: 1, decodeMode: .fill)
    }

    /// Magnified just enough to show the same circle as the piece.
    private func glass(on size: CGSize) -> some View {
        let loupe = Self.loupe
        let zoom = loupe / (size.width * round.mystery.r * 2)
        return artwork
            .frame(width: size.width * zoom, height: size.height * zoom)
            .offset(x: loupe / 2 - size.width * zoom * x, y: loupe / 2 - size.height * zoom * y)
            .frame(width: loupe, height: loupe, alignment: .topLeading)
            .background(.black)
            .modifier(MysteryLamp(isOn: round.mystery.lamp == true))
            .clipShape(Circle())
            .overlay { Circle().strokeBorder(.white, lineWidth: 5).padding(-5) }
            .overlay { Circle().strokeBorder(.black, lineWidth: 2).padding(-7) }
            .position(x: size.width * x, y: size.height * y)
    }

    private func light(on size: CGSize) -> some View {
        let center = round.mystery.light(aspect: round.mystery.aspect)
        let radius = size.width * Mystery.lightRadius
        return RadialGradient(stops: [.init(color: .clear, location: 0.94), .init(color: .black.opacity(0.72), location: 1)],
                              center: UnitPoint(x: center.x, y: center.y), startRadius: 0, endRadius: radius)
            .frame(width: size.width, height: size.height)
            .transition(.opacity)
    }

    private func ring(diameter: CGFloat) -> some View {
        Circle().strokeBorder(GalleryTheme.accent, lineWidth: 5)
            .overlay { Circle().strokeBorder(.black.opacity(0.8), lineWidth: 2).padding(-2) }
            .frame(width: diameter + 10, height: diameter + 10)
    }
}

// MARK: - Pieces

/// The round fragment itself, cut from the full-resolution work.
struct MysteryPiece: View {
    let mystery: Mystery
    @State private var piece: (id: String, image: UIImage)?

    var body: some View {
        ZStack {
            Color(white: 0.12)
            if let piece, piece.id == mystery.id {
                Image(uiImage: piece.image).resizable().interpolation(.high)
            }
        }
        .modifier(MysteryLamp(isOn: mystery.lamp == true))
        .clipShape(Circle())
        .task(id: mystery.id) {
            guard piece?.id != mystery.id, let image = await MysteryPieces.shared.piece(of: mystery),
                  !Task.isCancelled else { return }
            piece = (mystery.id, image)
        }
    }
}

/// Brightens a detail that is lost in the dark, about three times.
private struct MysteryLamp: ViewModifier {
    let isOn: Bool

    func body(content: Content) -> some View {
        if isOn {
            content.overlay { Color(white: 0.68).blendMode(.colorDodge) }.compositingGroup()
        } else {
            content
        }
    }
}

/// Serializes crops, including the full-size fallback for a missing clue.
private actor MysteryPieces {
    static let shared = MysteryPieces()
    private let pieces = NSCache<NSString, UIImage>()

    init() {
        pieces.countLimit = 8
        pieces.totalCostLimit = 6 * 1024 * 1024
    }

    func piece(of mystery: Mystery) -> UIImage? {
        if let piece = pieces.object(forKey: mystery.id as NSString) { return piece }
        guard !Task.isCancelled, let piece = autoreleasepool(invoking: { artworkPiece(of: mystery) }) else { return nil }
        if let bitmap = piece.cgImage {
            pieces.setObject(piece, forKey: mystery.id as NSString, cost: bitmap.bytesPerRow * bitmap.height)
        }
        return piece
    }
}
