import SwiftUI
import UIKit

/// Owns the session and today's painting. This view, the navigation, and the
/// scrolling gallery never read the session's changing state, so opening a
/// painting or resolving a purchase does not lay out the gallery again. The two
/// modifiers and `LifetimePassButton` observe that state instead.
struct ContentView: View {
    @State private var session: GallerySession
    @State private var paintingOfTheDay: Painting

    init(session: GallerySession? = nil) {
        let session = session ?? GallerySession()
        _session = State(initialValue: session)
        _paintingOfTheDay = State(initialValue: session.freePainting)
    }

    var body: some View {
        GalleryNavigation(paintingOfTheDay: paintingOfTheDay)
            .foregroundStyle(GalleryTheme.ink)
            .modifier(GalleryLifecycle(session: session, paintingOfTheDay: $paintingOfTheDay))
            .environment(session)
    }
}

private struct GalleryNavigation: View {
    let paintingOfTheDay: Painting
    @Environment(GallerySession.self) private var session
    @State private var navigationPath: [Artist] = []

    var body: some View {
        NavigationStack(path: $navigationPath) {
            ScrollViewReader { scrollProxy in
                GalleryHomeScrollView(paintingOfTheDay: paintingOfTheDay)
                    .onChange(of: navigationPath) { oldPath, newPath in
                        if newPath.isEmpty, let artist = oldPath.first {
                            scrollProxy.scrollTo(artist.id, anchor: .center)
                        }
                    }
            }
            .background(GalleryTheme.paper.ignoresSafeArea())
            .navigationDestination(for: Artist.self) { artist in
                ArtistView(artist: artist) { session.present(.painting($0)) }
            }
            .toolbar(.hidden, for: .navigationBar)
            .modifier(GalleryPresentation(session: session, paintingOfTheDay: paintingOfTheDay))
        }
    }
}

/// Shows the full-screen artwork or the store over the gallery.
private struct GalleryPresentation: ViewModifier {
    @Bindable var session: GallerySession
    let paintingOfTheDay: Painting

    func body(content: Content) -> some View {
        content
            .fullScreenCover(isPresented: Binding(
                get: { session.isPresenting },
                set: { if !$0 { session.dismissPresentation() } }
            )) {
                Group {
                    if let selection = session.selection {
                        ScreensaverPresentation(selection: selection)
                            .id(selection.id)
                            .task(id: session.timer.run) { [run = session.timer.run] in
                                await session.waitForViewingTimer(run)
                            }
                    } else {
                        PaywallView(purchases: session.purchases, painting: paywallPainting,
                                    onClose: session.dismissPresentation)
                    }
                }
                // Gallery and checkout inherit tvOS appearance. Full-screen
                // art uses dark chrome so system panels stay legible over art.
                .preferredColorScheme(session.selection == nil ? nil : .dark)
                .foregroundStyle(session.selection == nil ? GalleryTheme.ink : Color.white)
                .alert("Artwork unavailable", isPresented: $session.linkError) {
                    Button("OK", role: .cancel) { }
                } message: {
                    Text("This item is no longer in the gallery. Choose another painting or gradient.")
                }
            }
    }

    private var paywallPainting: Painting {
        if case .exhibition(let show) = session.pendingSelection { return show.stops[0].painting }
        if case .painting(let painting) = session.pendingSelection { return painting }
        if case .canvas(let painting) = session.pendingSelection, let work = painting ?? StrokeFilm.paintings.first { return work }
        // Naming a painting from the casebook would give an answer away.
        return PaintingData.shared.painting(named: "Botticelli/Birth_of_Venus") ?? paintingOfTheDay
    }
}

/// Links, purchase checks, the idle timer, the daily change, and memory warnings.
private struct GalleryLifecycle: ViewModifier {
    let session: GallerySession
    @Binding var paintingOfTheDay: Painting
    @Environment(\.scenePhase) private var scenePhase
    @State private var clockChangeID = UUID()

    func body(content: Content) -> some View {
        content
            .onOpenURL { session.open($0) }
            .onChange(of: session.selection != nil) { _, _ in updateIdleTimer() }
            .onChange(of: scenePhase) { _, _ in updateIdleTimer() }
            .task(id: scenePhase) {
                guard scenePhase == .active else { return }
                await session.purchases.prepare()
                session.reconcileAccess()
            }
            .onChange(of: session.purchases.entitlement) { _, _ in session.reconcileAccess() }
            .alert("Artwork unavailable", isPresented: Binding(
                get: { session.linkError && !session.isPresenting },
                set: { session.linkError = $0 }
            )) {
                Button("OK", role: .cancel) { }
            } message: {
                Text("This item is no longer in the gallery. Choose another painting or gradient.")
            }
            .task(id: scenePhase == .active ? clockChangeID : nil) {
                guard scenePhase == .active else { return }
                // Sleep until the next calendar boundary, including DST changes.
                // Foregrounding restarts the task and refreshes immediately.
                while !Task.isCancelled {
                    refreshDay()
                    let now = Date()
                    guard let nextDay = Calendar.current.dateInterval(of: .day, for: now)?.end else { return }
                    do { try await Task.sleep(for: .seconds(max(1, nextDay.timeIntervalSince(now)))) }
                    catch { return }
                }
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.significantTimeChangeNotification)) { _ in
                // Recompute both today's selection and the next midnight deadline
                // after clock/time-zone changes; the old sleep uses elapsed time.
                clockChangeID = UUID()
            }
            .onReceive(NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)) { _ in
                ImageCache.shared.removeAll()
            }
    }

    private func updateIdleTimer() {
        UIApplication.shared.isIdleTimerDisabled = session.selection != nil && scenePhase == .active
    }

    private func refreshDay() {
        let today = session.freePainting
        if paintingOfTheDay != today { paintingOfTheDay = today }
        session.reconcileAccess()
        TopShelfManager.shared.refreshIfNeeded()
    }
}

private struct GalleryHomeScrollView: View {
    let paintingOfTheDay: Painting

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 46) {
                GalleryMasthead()
                PaintingOfTheDaySection(painting: paintingOfTheDay)
                RecentlyUsedSection()
                MysterySection(paintingOfTheDay: paintingOfTheDay)
                BlankCanvasSection(paintingOfTheDay: paintingOfTheDay)
                ExhibitionsSection()
                DirectorsCutSection(paintings: PaintingData.shared.directorsCut)
                ArtistsSection(artists: PaintingData.shared.artists)
                GradientsSection()
                HStack {
                    Text("Art for the everyday.").font(GalleryTheme.display(38))
                    Spacer()
                    GalleryEyebrow("Gallery Glow · The collection")
                }
                .padding(.horizontal, 64)
                .padding(.bottom, 40)
            }
            .padding(.top, 25)
        }
    }
}

private struct GalleryMasthead: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 20) {
            HStack {
                GalleryEyebrow("Your private art collection")
                Spacer()
                ViewingTimerButton()
                LifetimePassButton()
            }
            HStack(alignment: .bottom, spacing: 50) {
                Text("GALLERY GLOW")
                    .font(GalleryTheme.wordmark(150))
                    .tracking(-5)
                    .lineLimit(1).minimumScaleFactor(0.7)
                    .accessibilityAddTraits(.isHeader)
                Spacer(minLength: 0)
                VStack(alignment: .leading, spacing: 10) {
                    Text("A space for art.\nA moment for you.")
                        .font(GalleryTheme.display(29)).lineSpacing(-2)
                    Text("\(PaintingData.shared.artists.count) artists  ·  \(GradientPalette.allCases.count) ambient scenes")
                        .font(.system(size: 18)).foregroundStyle(GalleryTheme.secondary)
                }
                .padding(.bottom, 20)
            }
        }
        .padding(.horizontal, 64)
    }
}

private struct ViewingTimerButton: View {
    @Environment(GallerySession.self) private var session
    @State private var choosing = false

    var body: some View {
        Button { choosing = true } label: {
            HStack(spacing: 12) {
                Image(systemName: "timer")
                Text(session.timer.next?.label ?? "Timer")
            }
            .font(.system(size: 20, weight: .medium))
        }
        .buttonStyle(GalleryButtonStyle())
        .accessibilityIdentifier("viewing-timer")
        .accessibilityLabel("Viewing timer")
        .accessibilityValue(session.timer.next?.label ?? "Off")
        .confirmationDialog("Viewing timer", isPresented: $choosing, titleVisibility: .visible) {
            ForEach(ViewingTimer.Length.allCases, id: \.rawValue) { length in
                Button(length.label) { session.timer.next = length }
            }
            if session.timer.next != nil {
                Button("Turn off timer") { session.timer.next = nil }
            }
            Button("Cancel", role: .cancel) { }
        } message: {
            Text("Return to the gallery after your next full-screen viewing. The timer starts when the art opens and runs just once.")
        }
    }
}

/// The only part of the scrolling gallery that depends on the purchase.
private struct LifetimePassButton: View {
    @Environment(GallerySession.self) private var session

    var body: some View {
        let isUnlocked = session.purchases.isUnlocked
        Button { session.showStore() } label: {
            HStack(spacing: 14) {
                Text(isUnlocked ? "Your lifetime pass" : "Explore lifetime")
                Image(systemName: isUnlocked ? "checkmark.seal" : "arrow.up.right")
            }
            .font(.system(size: 20, weight: .medium))
        }
        .buttonStyle(GalleryButtonStyle())
        .accessibilityIdentifier("purchaseBannerButton")
    }
}

struct PaintingOfTheDaySection: View {
    let painting: Painting
    @Environment(GallerySession.self) private var session
    @FocusState private var isFocused: Bool
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    var body: some View {
        Button { session.present(.painting(painting)) } label: {
            HStack(alignment: .center, spacing: 58) {
                FramedPainting(painting: painting, isFocused: isFocused)
                    .scaleEffect(isFocused ? 1.012 : 1)
                VStack(alignment: .leading, spacing: 24) {
                    HStack(spacing: 8) {
                        Circle().fill(GalleryTheme.accent).frame(width: 9, height: 9)
                        GalleryEyebrow("On view today · Free")
                    }
                    Text(painting.title)
                        .font(GalleryTheme.display(52)).tracking(-1.5)
                        .lineLimit(3).minimumScaleFactor(0.8)
                    Text("\(painting.artistName)  ·  \(String(painting.year))")
                        .font(.system(size: 22)).foregroundStyle(GalleryTheme.secondary)
                    Text(painting.description)
                        .font(.system(size: 23)).lineSpacing(6)
                        .foregroundStyle(GalleryTheme.secondary).lineLimit(4)
                    Spacer(minLength: 0)
                    HStack {
                        Text("View artwork").font(.system(size: 23, weight: .semibold))
                        Spacer()
                        GalleryArrow(filled: true)
                    }
                    .padding(.leading, 26).padding(.trailing, 9).padding(.vertical, 9)
                    .background(GalleryTheme.surface, in: Capsule())
                }
                .padding(.vertical, 14)
                .frame(width: 440)
            }
            .frame(height: 520)
            .foregroundStyle(GalleryTheme.ink)
            // Today's work is free for everyone, so it is always worth preparing.
            .background { FullScreenPrefetch(painting: painting, alwaysEnabled: true) }
        }
        .buttonStyle(GalleryArtworkButtonStyle())
        .focused($isFocused)
        .defaultFocus($isFocused, true)
        .animation(reduceMotion ? nil : .easeOut(duration: 0.2), value: isFocused)
        .accessibilityIdentifier("painting-of-the-day")
        .accessibilityLabel("\(painting.title), \(painting.artistName), \(String(painting.year)), Painting of the Day")
        .accessibilityValue("Free today")
        .accessibilityHint("Open today's artwork full screen for free")
        .padding(.horizontal, 64)
    }
}

struct RecentlyUsedSection: View {
    @Environment(GallerySession.self) private var session
    private var items: [(RecentlyUsedItem, GallerySession.Selection)] {
        RecentlyUsedManager.shared.items.compactMap { item in
            GallerySession.selection(kind: item.type.rawValue, identifier: item.identifier).map { (item, $0) }
        }
    }
    var body: some View {
        let items = self.items
        if !items.isEmpty {
            VStack(alignment: .leading, spacing: 26) {
                GallerySectionHeading(number: "↳", title: "Recently Viewed", detail: "Pick up where you left off")
                ScrollView(.horizontal) {
                    LazyHStack(spacing: 36) {
                        ForEach(items, id: \.1.id) { item, selection in
                            Button { session.present(selection) } label: {
                                Group {
                                    switch selection {
                                    case .painting(let painting): DirectorsCutCard(painting: painting)
                                    case .exhibition(let show): ExhibitionCard(exhibition: show)
                                    case .gradient(let palette): GradientCard(palette: palette)
                                    // Never recorded. See `recordAsRecent`.
                                    case .casebook, .canvas: EmptyView()
                                    }
                                }
                                .frame(width: 400)
                            }
                            .buttonStyle(GalleryButtonStyle(card: true))
                            .accessibilityLabel(item.title)
                            .accessibilityHint("Open screensaver")
                            .accessibilityIdentifier("recent-\(selection.id)")
                        }
                    }
                    .padding(.horizontal, 64)
                    .padding(.vertical, 18)
                }
                .scrollClipDisabled()
            }
        }
    }
}

struct DirectorsCutSection: View {
    let paintings: [Painting]
    @Environment(GallerySession.self) private var session
    private let columns = [GridItem(.adaptive(minimum: 400, maximum: 600), spacing: 36)]
    var body: some View {
        LazyVGrid(columns: columns, spacing: 40) {
            Section {
                ForEach(paintings) { painting in
                    Button { session.present(.painting(painting)) } label: { DirectorsCutCard(painting: painting) }
                        .buttonStyle(GalleryButtonStyle(card: true))
                        .accessibilityIdentifier("directors-cut-\(painting.id)")
                        .accessibilityLabel("\(painting.title), \(painting.artistName), \(String(painting.year))")
                }
            } header: {
                GallerySectionHeading(number: "02", title: "Director’s Cut", detail: "\(paintings.count) selected works",
                                      horizontalPadding: 0)
                    .padding(.bottom, -6) // 34 points above the first row.
            }
        }
        .padding(.horizontal, 64)
    }
}

struct DirectorsCutCard: View {
    let painting: Painting
    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            GalleryFrame(inset: 13) {
                PaintingImage(painting.imageName, contentMode: .fit,
                              targetSize: ImageRequest.cardSize, decodeMode: .fill)
                    .frame(height: 210)
            }
            HStack(alignment: .top, spacing: 12) {
                VStack(alignment: .leading, spacing: 8) {
                    Text(painting.title).font(GalleryTheme.display(26)).lineLimit(2, reservesSpace: true)
                    Text(painting.artistName).font(.system(size: 18)).foregroundStyle(GalleryTheme.secondary)
                }
                Spacer(minLength: 0)
                Text(String(painting.year)).font(.system(size: 18)).foregroundStyle(GalleryTheme.secondary)
            }
            .padding(.horizontal, 5)
        }
        .padding(20)
        .padding(.bottom, 5)
        .foregroundStyle(GalleryTheme.ink)
        .background { FullScreenPrefetch(painting: painting) }
    }
}

struct ArtistsSection: View {
    let artists: [Artist]
    private let columns = [GridItem(.adaptive(minimum: 300, maximum: 440), spacing: 36)]
    var body: some View {
        LazyVGrid(columns: columns, spacing: 40) {
            Section {
                ForEach(artists) { artist in
                    NavigationLink(value: artist) { ArtistCard(artist: artist) }
                        .buttonStyle(GalleryButtonStyle(card: true))
                        .accessibilityIdentifier("artist-\(artist.id)")
                        .id(artist.id)
                }
            } header: {
                GallerySectionHeading(number: "03", title: "The Artists", detail: "Behind the brushstrokes",
                                      horizontalPadding: 0)
                    .padding(.bottom, -6) // 34 points above the first row.
            }
        }
        .padding(.horizontal, 64)
    }
}

struct ArtistCard: View {
    let artist: Artist
    var body: some View {
        VStack(alignment: .leading, spacing: 21) {
            if let painting = artist.paintings.first {
                PaintingImage(painting.imageName, targetSize: ImageRequest.cardSize)
                    .frame(height: 260)
                    .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
                    .overlay(RoundedRectangle(cornerRadius: 26).strokeBorder(GalleryTheme.ink.opacity(0.1), lineWidth: 1))
            }
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 7) {
                    Text(artist.name).font(GalleryTheme.display(28)).lineLimit(2, reservesSpace: true)
                    Text(artist.nationality).font(.system(size: 18)).foregroundStyle(GalleryTheme.secondary)
                }
                Spacer(minLength: 0)
                Image(systemName: "arrow.up.right").font(.system(size: 20))
            }
            .padding(.horizontal, 7)
        }
        .padding(17).padding(.bottom, 7)
        .foregroundStyle(GalleryTheme.ink)
    }
}

struct GradientsSection: View {
    @Environment(GallerySession.self) private var session
    private let columns = [GridItem(.adaptive(minimum: 300, maximum: 440), spacing: 36)]
    var body: some View {
        LazyVGrid(columns: columns, spacing: 40) {
            Section {
                ForEach(GradientPalette.allCases) { palette in
                    Button { session.present(.gradient(palette)) } label: { GradientCard(palette: palette) }
                        .buttonStyle(GalleryButtonStyle(card: true))
                        .accessibilityIdentifier("gradient-card-\(palette.id)")
                }
            } header: {
                GallerySectionHeading(number: "04", title: "Color in Motion", detail: "A change of atmosphere",
                                      horizontalPadding: 0)
                    .padding(.bottom, -6) // 34 points above the first row.
            }
        }
        .padding(.horizontal, 64)
    }
}

struct GradientCard: View {
    let palette: GradientPalette

    var body: some View {
        VStack(alignment: .leading, spacing: 21) {
            GradientSwatch(palette: palette)
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 7) {
                    Text(palette.rawValue).font(GalleryTheme.display(28))
                    Text(palette.displayDescription).font(.system(size: 18)).foregroundStyle(GalleryTheme.secondary)
                }
                Spacer()
                Image(systemName: "play.circle").font(.system(size: 28))
            }
            .padding(.horizontal, 7)
        }
        .padding(17).padding(.bottom, 7)
        .foregroundStyle(GalleryTheme.ink)
    }
}

private struct GradientSwatch: View {
    let palette: GradientPalette

    /// Opacity from centre to edge of a Gaussian-blurred ellipse, fitted to
    /// 180×130 at radius 45 and 160×140 at radius 40. A plain gradient matches
    /// the blur to about 1% without two live blur passes per card while scrolling.
    private static let upperOpacities = [0.7515, 0.7333, 0.6802, 0.5974, 0.4939, 0.3818, 0.2741,
                                         0.1817, 0.1107, 0.0617, 0.0314, 0.0146, 0]
    private static let lowerOpacities = [0.8240, 0.8055, 0.7508, 0.6637, 0.5522, 0.4287, 0.3080,
                                         0.2031, 0.1223, 0.0668, 0.0330, 0.0147, 0]
    private static func glow(_ color: Color, _ opacities: [Double]) -> EllipticalGradient {
        EllipticalGradient(stops: opacities.enumerated().map { index, opacity in
            Gradient.Stop(color: color.opacity(opacity),
                          location: CGFloat(index) / CGFloat(opacities.count - 1))
        })
    }

    /// Built once per palette, because the stops never change.
    private static let glows: [GradientPalette: (upper: EllipticalGradient, lower: EllipticalGradient)] = {
        var glows: [GradientPalette: (upper: EllipticalGradient, lower: EllipticalGradient)] = [:]
        for palette in GradientPalette.allCases {
            glows[palette] = (upper: glow(palette.previewColors[1], upperOpacities),
                              lower: glow(palette.previewColors[2], lowerOpacities))
        }
        return glows
    }()

    var body: some View {
        let glows = Self.glows[palette]
        LinearGradient(colors: palette.previewColors, startPoint: .topLeading, endPoint: .bottomTrailing)
            .frame(height: 250)
            // Overlays, because the glows are wider than a narrow card.
            .overlay { glows?.upper.frame(width: 394.6, height: 333.8).offset(x: 70, y: -40) }
            .overlay { glows?.lower.frame(width: 350.7, height: 324.6).offset(x: -80, y: 50) }
            .clipShape(RoundedRectangle(cornerRadius: 26, style: .continuous))
            // Scrolling and focus then move one flat texture, not three gradients.
            .drawingGroup()
    }
}

#Preview { ContentView() }
