import SwiftUI
import Observation

/// One presentation owner for cards, artist pages, and Top Shelf links. Updating
/// the selection replaces an open screensaver without stacking modal covers.
@MainActor @Observable
final class GallerySession {
    enum Selection: Identifiable, Equatable {
        case painting(Painting)
        case gradient(GradientPalette)
        case exhibition(Exhibition)
        case casebook(Casebook)
        /// The painting on the easel or the only one offered. Nil offers all of them.
        case canvas(Painting?)

        var id: String {
            switch self {
            case .painting(let painting): "painting/\(painting.id)"
            case .exhibition(let show): "exhibition/\(show.id)"
            case .gradient(let palette): "gradient/\(palette.id)"
            case .casebook(let casebook): "casebook/\(casebook.id)"
            case .canvas(let painting): "canvas/\(painting?.id ?? "")"
            }
        }

        var isCanvas: Bool { if case .canvas = self { true } else { false } }
    }

    var timer = ViewingTimer()
    var selection: Selection? {
        didSet {
            if oldValue?.id != selection?.id { canvasUse = .choosing }
            if selection == nil { timer.end() }
            // Choosing a painting for the canvas is still browsing.
            else if selection?.isCanvas != true { timer.begin() }
        }
    }

    /// What a canvas is doing while it is presented.
    enum CanvasUse { case choosing, painting, paused }
    private(set) var canvasUse = CanvasUse.choosing

    func canvasIs(_ use: CanvasUse) {
        guard selection?.isCanvas == true else { return }
        canvasUse = use
        if use != .choosing { timer.begin() }
    }

    /// Art on screen holds off the system screensaver. The canvas does so only while it
    /// is painting or finished, not while someone chooses or after they pause it.
    var keepsAwake: Bool {
        selection?.isCanvas == true ? canvasUse == .painting : selection != nil
    }

    func waitForViewingTimer(_ run: ViewingTimer.Run?) async {
        guard let run else { return }
        do { try await run.wait() } catch { return }
        guard selection != nil, timer.isDue(run) else { return }
        dismissPresentation()
    }

    var linkError = false
    let purchases: PurchaseManager
    private(set) var pendingSelection: Selection?
    var isStorePresented = false
    private let now: () -> Date
    private var freeViewingSelectionID: String?

    init(purchases: PurchaseManager? = nil, now: @escaping () -> Date = Date.init) {
        self.purchases = purchases ?? PurchaseManager()
        self.now = now
    }

    // A main-actor deinit is the default, and nested ones can crash on some
    // systems ("pointer being freed was not allocated"). This needs no actor.
    nonisolated deinit {}

    var isPresenting: Bool { selection != nil || isStorePresented }
    var freePainting: Painting { PaintingData.shared.paintingOfTheDay(on: now()) }

    private func isFree(_ selection: Selection) -> Bool {
        switch selection {
        case .painting(let painting): painting.id == freePainting.id
        // Today's detail shows one painting full screen, the one that is free.
        case .casebook(let casebook): casebook.onlyPainting == freePainting.id
        // Whatever is on the easel may be finished, after midnight and after a refund.
        case .canvas(let painting):
            painting != nil && (painting?.id == freePainting.id || painting?.id == CanvasEasel.shared.session?.paintingID)
        case .exhibition, .gradient: false
        }
    }

    /// Whether this painting may begin on a new canvas now. What is on the easel already
    /// may be finished, but that doesn't make it free to start again.
    func canBegin(_ painting: Painting) -> Bool {
        purchases.isUnlocked || painting.id == freePainting.id
    }

    private func canAccess(_ selection: Selection) -> Bool {
        purchases.isUnlocked || isFree(selection)
    }

    func showStore() { isStorePresented = true }

    func dismissPresentation() {
        selection = nil
        pendingSelection = nil
        isStorePresented = false
        freeViewingSelectionID = nil
    }

    func reconcileAccess() {
        if let pendingSelection, canAccess(pendingSelection) {
            self.pendingSelection = nil
            isStorePresented = false
            present(pendingSelection)
        } else if pendingSelection != nil, !isStorePresented, purchases.entitlement != .checking {
            showStoreForPendingSelection()
        } else if purchases.entitlement != .checking, let selection,
                  selection.id != freeViewingSelectionID, !canAccess(selection) {
            self.selection = nil
            pendingSelection = selection
            isStorePresented = true
        }
    }

    func present(_ selection: Selection) {
        linkError = false
        let isDailyArtwork = isFree(selection)
        guard purchases.isUnlocked || isDailyArtwork else {
            pendingSelection = selection
            if purchases.entitlement == .checking, !isStorePresented {
                waitForOwnership(of: selection)
            } else {
                showStoreForPendingSelection()
            }
            return
        }
        pendingSelection = nil
        isStorePresented = false
        // An admitted free viewing session is uninterrupted by midnight or a
        // delayed StoreKit response. Reopening always checks the current day.
        freeViewingSelectionID = isDailyArtwork ? selection.id : nil
        self.selection = selection
        recordAsRecent(selection)
    }

    /// Reordering the recents row in the same update as the cover would lay out
    /// the gallery behind it, so let the presentation go first.
    private func recordAsRecent(_ selection: Selection) {
        Task { @MainActor in
            await Task.yield()
            switch selection {
            // A looping exhibition mustn't displace ten individually chosen
            // works, or change the shared App Group schema used by Top Shelf.
            case .exhibition, .casebook, .canvas: break
            case .painting(let painting): RecentlyUsedManager.shared.addPainting(painting)
            case .gradient(let palette):
                RecentlyUsedManager.shared.addGradient(palette: palette.rawValue,
                                                      description: palette.displayDescription)
            }
        }
    }

    private func showStoreForPendingSelection() {
        freeViewingSelectionID = nil
        selection = nil
        isStorePresented = true
    }

    /// Right after launch, ownership is unknown rather than denied. A Top Shelf
    /// link would otherwise build the whole store for an owner, only to replace
    /// it. `reconcileAccess()` resolves this; the timeout covers a slow check.
    private func waitForOwnership(of requested: Selection) {
        Task { [weak self] in
            try? await Task.sleep(for: .milliseconds(800))
            guard let self, pendingSelection == requested, !isStorePresented,
                  purchases.entitlement == .checking else { return }
            showStoreForPendingSelection()
        }
    }

    func open(_ url: URL) {
        guard url.scheme?.lowercased() == "galleryglow" else { return }
        guard let selection = Self.selection(for: url) else {
            linkError = true
            return
        }
        present(selection)
    }

    static func selection(for url: URL) -> Selection? {
        guard url.scheme?.lowercased() == "galleryglow" else { return nil }
        // URL.path has already decoded percent escapes. Decoding it again would
        // break legitimate identifiers that contain a percent sign.
        let identifier = url.path.trimmingCharacters(in: CharacterSet(charactersIn: "/"))
        return selection(kind: url.host ?? "", identifier: identifier)
    }

    static func selection(kind: String, identifier: String) -> Selection? {
        switch kind {
        case "painting":
            return PaintingData.shared.painting(named: identifier).map(Selection.painting)
        case "exhibition":
            return Exhibition.all.first { $0.id == identifier }.map(Selection.exhibition)
        case "gradient":
            return GradientPalette(rawValue: identifier).map(Selection.gradient)
        case "casebook":
            return [Casebook.today(), Casebook.all].compactMap { $0 }.first { $0.id == identifier }.map(Selection.casebook)
        case "canvas":
            if identifier.isEmpty { return .canvas(nil) }
            return StrokeFilm.paintings.first { $0.id == identifier }.map { .canvas($0) }
        default: return nil
        }
    }
}

struct ScreensaverPresentation: View {
    let selection: GallerySession.Selection

    var body: some View {
        switch selection {
        case .painting(let painting): ScreensaverView(painting: painting)
        case .exhibition(let show): ExhibitionView(exhibition: show)
        case .gradient(let palette): GradientScreensaverView(palette: palette)
        case .casebook(let casebook): MysteryView(casebook: casebook)
        case .canvas(let painting): BlankCanvasView(painting: painting)
        }
    }
}
