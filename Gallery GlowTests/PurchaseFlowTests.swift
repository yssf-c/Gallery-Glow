import Testing
import StoreKit
@testable import Gallery_Glow

@MainActor
struct PurchaseFlowTests {
    @Test func missingProductNeverStartsAPurchase() async {
        let store = TestLifetimeStore()
        store.offer = nil
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        await manager.purchase()
        #expect(manager.offerError != nil)
        #expect(!manager.canPurchase)
        #expect(store.purchaseCalls == 0)
        store.offer = .init(displayPrice: "12,99 €", familyShareable: false)
        await manager.loadOffer()
        #expect(manager.offer?.displayPrice == "12,99 €")
        #expect(manager.offerError == nil)
    }

    @Test func ownerAccessDoesNotDependOnProductAvailability() async {
        let store = TestLifetimeStore()
        store.access = .unlocked
        store.offer = nil
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        #expect(manager.isUnlocked)
        #expect(!manager.canPurchase)
    }

    @Test func purchaseResumesTheMostRecentRequestedArtwork() async {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        session.present(.gradient(.aurora))
        #expect(session.selection == nil)
        #expect(session.isStorePresented)
        let painting = PaintingData.shared.allPaintings.first { $0.id != session.freePainting.id }!
        session.open(URL(string: "galleryglow://painting/\(painting.imageName)")!)
        #expect(session.pendingSelection == .painting(painting))
        await manager.purchase()
        session.reconcileAccess()
        #expect(session.selection == .painting(painting))
        #expect(session.pendingSelection == nil)
        #expect(!session.isStorePresented)
    }

    @Test func exhibitionLinksCheckOwnershipAndStopOnRevocation() async throws {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        let show = try #require(Exhibition.all.first)
        session.open(URL(string: "galleryglow://exhibition/\(show.id)")!)
        #expect(session.isStorePresented)
        #expect(session.selection == nil)
        #expect(session.pendingSelection == .exhibition(show))
        await manager.purchase()
        session.reconcileAccess()
        #expect(session.selection == .exhibition(show))
        store.continuation.yield(.locked)
        for _ in 0..<100 where manager.isUnlocked { await Task.yield() }
        session.reconcileAccess()
        #expect(session.selection == nil)
        #expect(session.isStorePresented)
        #expect(GallerySession.selection(kind: "exhibition", identifier: "unknown") == nil)
    }

    @Test func onlyTodaysDetailIsFreeAndTheCasebookNeedsLifetime() async throws {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        let today = try #require(Casebook.today())
        session.open(URL(string: "galleryglow://casebook/today")!)
        #expect(session.selection == .casebook(today))
        #expect(!session.isStorePresented)
        session.dismissPresentation()

        // A detail of any other painting is not free, whatever it is called.
        let other = try #require(Mystery.all.first { $0.painting != session.freePainting.id })
        session.present(.casebook(Casebook(id: "today", title: "Not today", mysteries: [other])))
        #expect(session.selection == nil && session.isStorePresented)
        session.dismissPresentation()

        session.open(URL(string: "galleryglow://casebook/all")!)
        #expect(session.selection == nil && session.isStorePresented)
        #expect(session.pendingSelection == .casebook(.all))
        await manager.purchase()
        session.reconcileAccess()
        #expect(session.selection == .casebook(.all))
        store.continuation.yield(.locked)
        for _ in 0..<100 where manager.isUnlocked { await Task.yield() }
        session.reconcileAccess()
        #expect(session.selection == nil && session.isStorePresented)
        #expect(GallerySession.selection(kind: "casebook", identifier: "unknown") == nil)
    }

    @Test func onlyTodaysPaintingCanBePaintedForFree() async throws {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let monet = try #require(PaintingData.shared.painting(named: "Monet/Cliffs_at_Pourville"))
        // Find a day on which it is free, and one on which it isn't.
        let days = (0..<200).map { Date(timeIntervalSinceReferenceDate: 800_000_000 + Double($0) * 86_400) }
        let free = try #require(days.first { PaintingData.shared.paintingOfTheDay(on: $0) == monet })
        let other = try #require(days.first { PaintingData.shared.paintingOfTheDay(on: $0) != monet })

        let session = GallerySession(purchases: manager, now: { free })
        session.open(URL(string: "galleryglow://canvas/Monet/Cliffs_at_Pourville")!)
        #expect(session.selection == .canvas(monet))
        session.present(.canvas(nil))
        #expect(session.selection == nil && session.isStorePresented)

        let later = GallerySession(purchases: manager, now: { other })
        // Not today's and not on the easel, so it needs the pass even by its own name.
        let saved = CanvasEasel.shared.session
        CanvasEasel.shared.put(nil)
        defer { CanvasEasel.shared.put(saved) }
        later.present(.canvas(monet))
        #expect(later.selection == nil && later.pendingSelection == .canvas(monet))
        later.dismissPresentation()
        // Begun while it was free, it may be finished later, but not begun again.
        CanvasEasel.shared.put(CanvasSession(paintingID: monet.id, start: free, finish: free + 3600))
        later.present(.canvas(monet))
        #expect(later.selection == .canvas(monet))
        #expect(!later.canBegin(monet) && session.canBegin(monet))
        later.dismissPresentation()
        later.open(URL(string: "galleryglow://canvas")!)
        #expect(later.isStorePresented && later.pendingSelection == .canvas(nil))
        await manager.purchase()
        later.reconcileAccess()
        #expect(later.selection == .canvas(nil))
        #expect(GallerySession.selection(kind: "canvas", identifier: "Hopper/Nighthawks") == nil)
    }

    @Test func onlyACanvasAtWorkKeepsTheScreenAwake() async throws {
        let store = TestLifetimeStore()
        store.access = .unlocked
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        #expect(!session.keepsAwake)
        session.timer.next = .short
        session.present(.canvas(nil))
        #expect(!session.keepsAwake && session.timer.run == nil && session.timer.next == .short)
        session.canvasIs(.painting)
        let run = try #require(session.timer.run)
        #expect(session.keepsAwake)
        session.canvasIs(.paused)
        #expect(!session.keepsAwake && session.timer.run == run)
        // Choosing another one doesn't give the viewer more time than they asked for.
        session.canvasIs(.choosing)
        #expect(!session.keepsAwake && session.timer.run == run)
        session.present(.gradient(.aurora))
        #expect(session.keepsAwake && session.timer.run == run)
        session.dismissPresentation()
        session.canvasIs(.painting)
        #expect(!session.keepsAwake && session.timer.run == nil)
    }

    @Test func aRefundLetsThePaintingOnScreenFinish() async throws {
        let store = TestLifetimeStore()
        store.access = .unlocked
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        let work = try #require(StrokeFilm.paintings.first { $0.id != session.freePainting.id })
        let saved = CanvasEasel.shared.session
        defer { CanvasEasel.shared.put(saved) }
        session.timer.next = .short
        session.present(.canvas(nil))
        // What the chooser does when a painting begins.
        CanvasEasel.shared.put(CanvasSession(paintingID: work.id, start: Date(), finish: Date() + 3600))
        session.present(.canvas(work))
        session.canvasIs(.painting)
        let run = try #require(session.timer.run)
        store.continuation.yield(.locked)
        for _ in 0..<100 where manager.isUnlocked { await Task.yield() }
        #expect(!manager.isUnlocked)
        session.reconcileAccess()
        #expect(session.selection == .canvas(work) && !session.isStorePresented && session.timer.run == run)
        session.canvasIs(.paused)
        session.reconcileAccess()
        #expect(session.selection == .canvas(work) && session.timer.run == run)
        // Choosing another one needs the pass again.
        session.present(.canvas(nil))
        #expect(session.selection == nil && session.isStorePresented)
    }

    @Test func cancellingDoesNotUnlockOrShowAnError() async {
        let store = TestLifetimeStore()
        store.result = .cancelled
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        await manager.purchase()
        #expect(!manager.isUnlocked)
        #expect(manager.message == nil)
        #expect(manager.canPurchase)
    }

    @Test func pendingApprovalArrivesThroughListener() async {
        let store = TestLifetimeStore()
        store.result = .pending
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        session.present(.gradient(.oceanBlue))
        await manager.purchase()
        #expect(manager.isPending)
        #expect(!manager.canPurchase)
        #expect(session.selection == nil)
        store.continuation.yield(.unlocked)
        for _ in 0..<100 where !manager.isUnlocked { await Task.yield() }
        session.reconcileAccess()
        #expect(manager.isUnlocked)
        #expect(!manager.isPending)
        #expect(manager.message == nil)
        #expect(session.selection == .gradient(.oceanBlue))
    }

    @Test func dismissedPaywallCannotOpenAbandonedArtworkAfterApproval() async {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        session.present(.gradient(.aurora))
        session.dismissPresentation()
        store.continuation.yield(.unlocked)
        for _ in 0..<100 where !manager.isUnlocked { await Task.yield() }
        session.reconcileAccess()
        #expect(manager.isUnlocked)
        #expect(!session.isPresenting)
    }

    @Test func restoredOwnershipResumesTheSelection() async {
        let store = TestLifetimeStore()
        store.restoreAccess = .unlocked
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        session.present(.gradient(.aurora))
        await manager.restore()
        session.reconcileAccess()
        #expect(session.selection == .gradient(.aurora))
        #expect(manager.operation == .idle)
    }

    @Test func restoreWithNoPurchaseExplainsWhatToDo() async {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        await manager.restore()
        #expect(!manager.isUnlocked)
        #expect(manager.message?.contains("No lifetime purchase") == true)
    }

    @Test func unverifiedPurchaseNeverGrantsAccessOrInvitesASecondCharge() async {
        let store = TestLifetimeStore()
        store.purchaseError = StoreKitLifetimeStore.Failure.verification
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        await manager.purchase()
        #expect(manager.entitlement == .unverified)
        #expect(!manager.canPurchase)
        #expect(manager.message?.contains("Restore Purchase") == true)
    }

    @Test func failedPurchaseCanBeRetried() async {
        let store = TestLifetimeStore()
        store.purchaseError = StoreKitError.networkError(URLError(.notConnectedToInternet))
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        await manager.purchase()
        #expect(!manager.isUnlocked)
        #expect(manager.canPurchase)
        #expect(manager.message?.contains("connection") == true)
        store.purchaseError = nil
        await manager.purchase()
        #expect(manager.isUnlocked)
        #expect(manager.message == nil)
    }

    @Test func operationsAreMutuallyExclusive() async {
        let store = TestLifetimeStore()
        store.suspendPurchase = true
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let first = Task { await manager.purchase() }
        for _ in 0..<100 where store.purchaseContinuation == nil { await Task.yield() }
        await manager.purchase()
        await manager.restore()
        #expect(store.purchaseCalls == 1)
        #expect(store.restoreCalls == 0)
        #expect(manager.isBusy)
        store.purchaseContinuation?.resume()
        await first.value
        #expect(manager.isUnlocked)
        #expect(!manager.isBusy)
    }

    @Test func oldEntitlementReadCannotOverwriteANewPurchase() async {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        store.suspendEntitlement = true
        let refresh = Task { await manager.refreshEntitlement() }
        for _ in 0..<100 where store.entitlementContinuation == nil { await Task.yield() }
        await manager.purchase()
        store.entitlementContinuation?.resume(returning: .locked)
        await refresh.value
        #expect(manager.isUnlocked)
    }

    @Test func aSecondCheckDoesNotDiscardTheFirstAnswer() async {
        let store = TestLifetimeStore()
        store.suspendEntitlement = true
        let manager = PurchaseManager(store: store)
        let launch = Task { await manager.refreshEntitlement() }
        for _ in 0..<1000 where store.entitlementContinuation == nil { await Task.yield() }
        let launchAnswer = store.entitlementContinuation
        store.entitlementContinuation = nil
        // The store screen opens and checks again while the first is still waiting.
        let paywall = Task { await manager.refreshEntitlement() }
        for _ in 0..<1000 where store.entitlementContinuation == nil { await Task.yield() }
        launchAnswer?.resume(returning: .unlocked)
        await launch.value
        #expect(manager.isUnlocked)
        store.entitlementContinuation?.resume(returning: .unlocked)
        await paywall.value
        #expect(manager.isUnlocked)
    }

    @Test func anOlderCheckCannotReplaceANewerAnswer() async {
        let store = TestLifetimeStore()
        store.suspendEntitlement = true
        let manager = PurchaseManager(store: store)
        let older = Task { await manager.refreshEntitlement() }
        for _ in 0..<1000 where store.entitlementContinuation == nil { await Task.yield() }
        let olderAnswer = store.entitlementContinuation
        store.entitlementContinuation = nil
        let newer = Task { await manager.refreshEntitlement() }
        for _ in 0..<1000 where store.entitlementContinuation == nil { await Task.yield() }
        store.entitlementContinuation?.resume(returning: .locked)
        await newer.value
        olderAnswer?.resume(returning: .unlocked)
        await older.value
        #expect(manager.entitlement == .locked)
    }

    @Test func revocationClosesAnOpenViewer() async {
        let store = TestLifetimeStore()
        store.access = .unlocked
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        session.present(.gradient(.aurora))
        store.continuation.yield(.locked)
        for _ in 0..<100 where manager.isUnlocked { await Task.yield() }
        session.reconcileAccess()
        #expect(session.selection == nil)
        #expect(session.isStorePresented)
    }

    @Test func dailyArtworkIsFreeBeforeAndAfterAnUnavailableStoreCheck() async {
        let store = TestLifetimeStore()
        store.offer = nil
        let manager = PurchaseManager(store: store)
        let session = GallerySession(purchases: manager)
        let daily = session.freePainting
        #expect(manager.entitlement == .checking)
        session.present(.painting(daily))
        #expect(session.selection == .painting(daily))
        #expect(!session.isStorePresented)
        await manager.prepare()
        session.reconcileAccess()
        #expect(session.selection == .painting(daily))
        #expect(session.pendingSelection == nil)
        #expect(!session.isStorePresented)
        #expect(!manager.isUnlocked)
        #expect(store.purchaseCalls == 0)
    }

    @Test func ownersOpeningALinkAtLaunchNeverSeeTheStore() async {
        let store = TestLifetimeStore()
        store.access = .unlocked
        let manager = PurchaseManager(store: store)
        let session = GallerySession(purchases: manager)
        session.open(URL(string: "galleryglow://gradient/Aurora")!)
        #expect(session.selection == nil)
        #expect(!session.isStorePresented)
        await manager.prepare()
        session.reconcileAccess()
        #expect(session.selection == .gradient(.aurora))
        #expect(!session.isStorePresented)
    }

    @Test func nonOwnersOpeningALinkAtLaunchReachTheStoreOnceChecked() async throws {
        let manager = PurchaseManager(store: TestLifetimeStore())
        let session = GallerySession(purchases: manager)
        session.open(URL(string: "galleryglow://gradient/Aurora")!)
        #expect(session.selection == nil)
        await manager.prepare()
        session.reconcileAccess()
        #expect(session.isStorePresented)
        #expect(session.pendingSelection == .gradient(.aurora))

        // A check that never finishes still leads to the store.
        let stalled = GallerySession(purchases: PurchaseManager(store: TestLifetimeStore()))
        stalled.present(.gradient(.aurora))
        #expect(stalled.selection == nil && !stalled.isStorePresented)
        for _ in 0..<60 where !stalled.isStorePresented { try await Task.sleep(for: .milliseconds(50)) }
        #expect(stalled.isStorePresented)
    }

    @Test func cancellingAViewTaskDoesNotTruncateVerification() async {
        let store = TestLifetimeStore()
        store.access = .unlocked
        store.truncatesWhenCancelled = true
        let manager = PurchaseManager(store: store)
        let refresh = Task { await manager.refreshEntitlement() }
        refresh.cancel()
        await refresh.value
        #expect(manager.isUnlocked)
    }

    @Test func onlyTheDailyArtworkIsFreeThroughEveryPaintingLink() async {
        let manager = PurchaseManager(store: TestLifetimeStore())
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        for painting in PaintingData.shared.allPaintings {
            session.open(URL(string: "galleryglow://painting/\(painting.imageName)")!)
            if painting == session.freePainting {
                #expect(session.selection == .painting(painting))
                #expect(!session.isStorePresented)
            } else {
                #expect(session.selection == nil)
                #expect(session.pendingSelection == .painting(painting))
                #expect(session.isStorePresented)
            }
            session.dismissPresentation()
        }
        for palette in GradientPalette.allCases {
            session.present(.gradient(palette))
            #expect(session.selection == nil)
            #expect(session.isStorePresented)
            session.dismissPresentation()
        }
    }

    @Test func dailyAccessRotatesWithoutInterruptingTheOpenArtwork() async throws {
        let manager = PurchaseManager(store: TestLifetimeStore())
        await manager.prepare()
        var now = Date()
        let session = GallerySession(purchases: manager, now: { now })
        let yesterday = session.freePainting
        session.present(.painting(yesterday))
        now = try #require(Calendar.current.date(byAdding: .day, value: 1, to: now))
        let today = session.freePainting
        #expect(today != yesterday)
        session.reconcileAccess()
        #expect(session.selection == .painting(yesterday))
        session.dismissPresentation()
        session.present(.painting(yesterday))
        #expect(session.selection == nil)
        #expect(session.isStorePresented)
        session.present(.painting(today))
        #expect(session.selection == .painting(today))
        #expect(session.pendingSelection == nil)
        #expect(!session.isStorePresented)
        // Switching away from the free session cannot grant access to paid art.
        session.present(.gradient(.aurora))
        #expect(session.selection == nil)
        #expect(session.isStorePresented)
    }

    @Test func aPendingArtworkBecomingDailyNoLongerRequiresPurchase() async throws {
        let store = TestLifetimeStore()
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        var now = Date()
        let tomorrow = try #require(Calendar.current.date(byAdding: .day, value: 1, to: now))
        let session = GallerySession(purchases: manager, now: { now })
        let painting = PaintingData.shared.paintingOfTheDay(on: tomorrow)
        session.present(.painting(painting))
        #expect(session.isStorePresented)
        now = tomorrow
        session.reconcileAccess()
        #expect(session.selection == .painting(painting))
        #expect(session.pendingSelection == nil)
        #expect(!session.isStorePresented)
        #expect(store.purchaseCalls == 0)
    }

    @Test func revocationDoesNotCloseTheFreeDailyArtwork() async {
        let store = TestLifetimeStore()
        store.access = .unlocked
        let manager = PurchaseManager(store: store)
        await manager.prepare()
        let session = GallerySession(purchases: manager)
        let daily = session.freePainting
        session.present(.painting(daily))
        store.continuation.yield(.locked)
        for _ in 0..<100 where manager.isUnlocked { await Task.yield() }
        session.reconcileAccess()
        #expect(!manager.isUnlocked)
        #expect(session.selection == .painting(daily))
        #expect(!session.isStorePresented)
    }
}

@MainActor
private final class TestLifetimeStore: LifetimeStore {
    let updates: AsyncStream<GalleryEntitlement>
    let continuation: AsyncStream<GalleryEntitlement>.Continuation
    var offer: LifetimeOffer? = .init(displayPrice: "$9.99", familyShareable: true)
    var access: GalleryEntitlement = .locked
    var restoreAccess: GalleryEntitlement = .locked
    var result: StorePurchaseResult = .purchased
    var purchaseError: Error?
    var purchaseCalls = 0
    var restoreCalls = 0
    var suspendPurchase = false
    var suspendEntitlement = false
    var truncatesWhenCancelled = false
    var purchaseContinuation: CheckedContinuation<Void, Never>?
    var entitlementContinuation: CheckedContinuation<GalleryEntitlement, Never>?
    init() { (updates, continuation) = AsyncStream.makeStream(bufferingPolicy: .bufferingNewest(1)) }
    /// See `GallerySession.deinit`.
    nonisolated deinit {}
    func loadOffer() async throws -> LifetimeOffer? { offer }
    func entitlement() async -> GalleryEntitlement {
        if suspendEntitlement { return await withCheckedContinuation { entitlementContinuation = $0 } }
        if truncatesWhenCancelled && Task.isCancelled { return .locked }
        return access
    }
    func purchase() async throws -> StorePurchaseResult {
        purchaseCalls += 1
        if suspendPurchase { await withCheckedContinuation { purchaseContinuation = $0 } }
        if let purchaseError { throw purchaseError }
        return result
    }
    func restore() async throws {
        restoreCalls += 1
        access = restoreAccess
    }
}
