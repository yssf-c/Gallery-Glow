import Testing
import Foundation
import ImageIO
import SwiftUI
import UIKit
@testable import Gallery_Glow

@MainActor
struct PerformanceAndStateTests {
    @Test("Image identity includes pixels, artwork, and content mode")
    func requestIdentity() throws {
        let size = CGSize(width: 400, height: 225)
        let one = try #require(ImageRequest(imageName: "one", size: size, contentMode: .fill, scale: 1))
        let retina = try #require(ImageRequest(imageName: "one", size: size, contentMode: .fill, scale: 2))
        #expect(one != retina)
        #expect(one.pixelWidth >= 400 && retina.pixelWidth >= 800)
        #expect(one != ImageRequest(imageName: "two", size: size, contentMode: .fill, scale: 1))
        #expect(one != ImageRequest(imageName: "one", size: size, contentMode: .fit, scale: 1))
        #expect(one == ImageRequest(imageName: "one", size: CGSize(width: 401, height: 226), contentMode: .fill, scale: 1))
        #expect(ImageRequest(imageName: "one", size: .zero, contentMode: .fill, scale: 1) == nil)
        #expect(ImageRequest(imageName: "one", size: size, contentMode: .fill, scale: .infinity) == nil)
    }

    @Test("TV sizes are requested exactly, and other sizes share 64-pixel steps")
    func screenSizesStayExact() throws {
        let screen = CGSize(width: 1920, height: 1080)
        let hd = try #require(ImageRequest(imageName: "one", size: screen, contentMode: .fill, scale: 1))
        let uhd = try #require(ImageRequest(imageName: "one", size: screen, contentMode: .fill, scale: 2))
        #expect(hd.size == screen)
        #expect(uhd.size == CGSize(width: 3840, height: 2160))
        #expect(ImageRequest.heroSize == screen)
        // Layout arithmetic can miss a whole number by a rounding error.
        let nearly = CGSize(width: 1920.0000001, height: 1079.9999999)
        #expect(ImageRequest(imageName: "one", size: nearly, contentMode: .fill, scale: 1) == hd)
        let other = try #require(ImageRequest(imageName: "one", size: CGSize(width: 1000, height: 1100), contentMode: .fill, scale: 1))
        #expect(other.pixelWidth == 1024 && other.pixelHeight == 1152)
    }

    @Test("Focusing a painting prepares the image that opening it asks for")
    func prefetchMatchesFullScreen() throws {
        func painting(_ aspectRatio: Double?, forced: Bool = false) -> Painting {
            Painting(title: "", year: 0, artistName: "", imageName: "Hopper/Nighthawks", description: "",
                     aspectRatio: aspectRatio, forceFullScreen: forced)
        }
        #expect(painting(16.0 / 9.0).shouldFillScreen)
        #expect(painting(1.6).shouldFillScreen)
        #expect(!painting(1.5).shouldFillScreen)
        #expect(!painting(2.2).shouldFillScreen)
        #expect(painting(2.2, forced: true).shouldFillScreen)
        let screenRatio: CGFloat = 16.0 / 9.0
        #expect(painting(2.2, forced: true).resolvedAspectRatio == screenRatio)
        // Without a catalog value, the ratio comes from the file.
        #expect(abs(painting(nil).resolvedAspectRatio - 4096.0 / 2235.0) < 0.001)

        for painting in PaintingData.shared.allPaintings + [painting(1.0), painting(1.7)] {
            let mode: ContentMode = painting.shouldFillScreen ? .fill : .fit
            let opened = try #require(ImageRequest(imageName: painting.imageName, size: ImageRequest.heroSize,
                                                   contentMode: mode, scale: 1))
            let opened4K = try #require(ImageRequest(imageName: painting.imageName, size: ImageRequest.heroSize,
                                                     contentMode: mode, scale: 2))
            #expect(FullScreenPrefetch.request(for: painting) == opened)
            #expect(FullScreenPrefetch.request(for: painting) == opened4K.standIn)
        }
    }

    @Test("Concurrent consumers share a decode and cache warm loads")
    func coalescedLoads() async throws {
        let probe = DecodeProbe()
        let cache = ImageCache()
        let loader = PaintingImageLoader(cache: cache, decode: { probe.decode($0) })
        let request = try #require(ImageRequest(imageName: "same", size: CGSize(width: 400, height: 225), contentMode: .fill, scale: 1))
        await withTaskGroup(of: Bool.self) { group in
            for _ in 0..<24 { group.addTask { await loader.image(for: request) != nil } }
            for await success in group { #expect(success) }
        }
        #expect(probe.count == 1)
        #expect(probe.mainThreadDecodes == 0)
        #expect(await loader.image(for: request) != nil)
        #expect(probe.count == 1)
        #expect(cache.preview(for: "same") != nil)
        cache.removeAll()
        #expect(cache.image(for: request) == nil)
        #expect(cache.preview(for: "same") == nil)
    }

    @Test("Scrolling bursts never run more than four decoders")
    func boundedDecoding() async {
        let probe = DecodeProbe()
        let loader = PaintingImageLoader(cache: ImageCache(), decode: { probe.decode($0) })
        await withTaskGroup(of: Bool.self) { group in
            for index in 0..<12 {
                let request = ImageRequest(imageName: "image-\(index)", size: CGSize(width: 400, height: 225), contentMode: .fill, scale: 1)!
                group.addTask { await loader.image(for: request) != nil }
            }
            for await success in group { #expect(success) }
        }
        #expect(probe.count == 12)
        #expect(probe.maximumConcurrent <= 4)
        #expect(probe.mainThreadDecodes == 0)
    }

    @Test("Cancelling one consumer leaves shared decoding available to others")
    func cancellationDoesNotPoisonSharedLoad() async throws {
        let probe = DecodeProbe()
        let loader = PaintingImageLoader(cache: ImageCache(), decode: { probe.decode($0) })
        let request = try #require(ImageRequest(imageName: "shared", size: CGSize(width: 400, height: 225), contentMode: .fill, scale: 1))
        let first = Task { await loader.image(for: request) }
        // Wait until actual work begins before cancelling its first consumer.
        for _ in 0..<1000 {
            if probe.count > 0 { break }
            try await Task.sleep(for: .milliseconds(1))
        }
        try #require(probe.count > 0)
        first.cancel()
        #expect(await loader.image(for: request) != nil)
        _ = await first.value
        #expect(probe.count == 1)
    }

    @Test("Cancelling every caller drops a decode that is still queued")
    func abandonedWorkIsNeverDecoded() async throws {
        let gate = DispatchSemaphore(value: 0)
        let order = DecodeOrder()
        let probe = DecodeProbe()
        let loader = PaintingImageLoader(cache: ImageCache(), decode: { request in
            order.append(request.imageName)
            if request.imageName.hasPrefix("busy") { _ = gate.wait(timeout: .now() + 10) }
            return probe.decode(request)
        })
        func request(_ name: String) -> ImageRequest {
            ImageRequest(imageName: name, size: CGSize(width: 400, height: 225), contentMode: .fill, scale: 1)!
        }
        // Fill every thumbnail slot, so everything after them has to queue.
        let busy = (0..<4).map { index in Task { await loader.image(for: request("busy-\(index)")) } }
        await order.wait(for: 4)
        let abandoned = (0..<2).map { _ in Task { await loader.image(for: request("abandoned")) } }
        let leaving = Task { await loader.image(for: request("shared")) }
        let staying = Task { await loader.image(for: request("shared")) }
        try await Task.sleep(for: .milliseconds(100))
        let started = ContinuousClock.now
        for task in abandoned + [leaving] { task.cancel() }
        for task in abandoned + [leaving] { #expect(await task.value == nil) }
        // Callers leave at once, rather than when a slot opens.
        #expect(ContinuousClock.now - started < .seconds(5))
        #expect(order.names.count == 4)

        for _ in 0..<4 { gate.signal() }
        for task in busy { #expect(await task.value != nil) }
        #expect(await staying.value != nil, "One caller leaving must not cancel the others")
        #expect(!order.names.contains("abandoned"))
        // Dropped work can still be asked for again.
        #expect(await loader.image(for: request("abandoned")) != nil)
        #expect(order.names.filter { $0 == "abandoned" }.count == 1)
        #expect(order.names.filter { $0 == "shared" }.count == 1)
    }

    @Test("Selecting a painting that is still queued for prefetch moves it to the front")
    func selectingAPrefetchRaisesItsPriority() async throws {
        let gate = DispatchSemaphore(value: 0)
        let order = DecodeOrder()
        let probe = DecodeProbe()
        let loader = PaintingImageLoader(cache: ImageCache(), decode: { request in
            order.append(request.imageName)
            if request.imageName.hasPrefix("busy") { _ = gate.wait(timeout: .now() + 10) }
            return probe.decode(request)
        })
        func request(_ name: String) -> ImageRequest { ImageRequest.fullHD(for: name)! }
        await withTaskGroup(of: Void.self) { group in
            // Fill both full-screen slots, then queue prefetches behind them.
            for name in ["busy-1", "busy-2"] {
                group.addTask { _ = await loader.image(for: request(name)) }
            }
            await order.wait(for: 2)
            for index in 0..<4 {
                group.addTask { _ = await loader.image(for: request("focused-\(index)"), isPrefetch: true) }
            }
            try? await Task.sleep(for: .milliseconds(250))
            group.addTask { _ = await loader.image(for: request("selected"), isPrefetch: true) }
            try? await Task.sleep(for: .milliseconds(250))
            group.addTask { _ = await loader.image(for: request("selected")) }
            try? await Task.sleep(for: .milliseconds(250))
            // One slot opens, so the next decode is the highest priority one.
            gate.signal()
            await order.wait(for: 3)
            gate.signal()
        }
        #expect(order.names.dropFirst(2).first == "selected")
        #expect(order.names.filter { $0 == "selected" }.count == 1)
    }

    @Test("Full-screen paintings do not wait behind a grid of thumbnails")
    func thumbnailsDoNotBlockFullScreen() async throws {
        let gate = DispatchSemaphore(value: 0)
        let order = DecodeOrder()
        let probe = DecodeProbe()
        let loader = PaintingImageLoader(cache: ImageCache(), decode: { request in
            order.append(request.imageName)
            if request.imageName.hasPrefix("busy") { _ = gate.wait(timeout: .now() + 10) }
            return probe.decode(request)
        })
        let busy = (0..<8).map { index in
            Task { await loader.image(for: ImageRequest.card(for: "busy-\(index)", scale: 2)!) }
        }
        await order.wait(for: 4)
        let started = ContinuousClock.now
        #expect(await loader.image(for: ImageRequest.fullHD(for: "selected")!) != nil)
        #expect(ContinuousClock.now - started < .seconds(5))
        for _ in 0..<8 { gate.signal() }
        for task in busy { _ = await task.value }
    }
    @Test("A finished painting never waits for its own quicker versions")
    func finalImageDoesNotWaitForSmallerOnes() async throws {
        let gate = DispatchSemaphore(value: 0)
        let probe = DecodeProbe()
        let master = try #require(ImageRequest(imageName: "a", size: CGSize(width: 1920, height: 1080), contentMode: .fill, scale: 2))
        let card = try #require(ImageRequest.card(for: "a", scale: 2))
        let loader = PaintingImageLoader(cache: ImageCache(), showsSmallerFirst: true, decode: { request in
            // Released after the test, or after a limit if the master does wait.
            if request == card { _ = gate.wait(timeout: .now() + 5) }
            return probe.decode(request)
        })
        var shown = 0
        let started = ContinuousClock.now
        #expect(await loader.image(for: master, startingWith: card) { _ in shown += 1 } != nil)
        #expect(ContinuousClock.now - started < .seconds(4))
        gate.signal()
        try await Task.sleep(for: .milliseconds(50))
        #expect(shown == 0, "A smaller version must not replace the finished painting")
    }

    @Test("Quicker versions appear in order while a 4K painting decodes")
    func smallerImagesAppearFirst() async throws {
        let gate = DispatchSemaphore(value: 0)
        let probe = DecodeProbe()
        let master = try #require(ImageRequest(imageName: "a", size: CGSize(width: 1920, height: 1080), contentMode: .fill, scale: 2))
        let loader = PaintingImageLoader(cache: ImageCache(), showsSmallerFirst: true, decode: { request in
            if request == master { _ = gate.wait(timeout: .now() + 5) }
            return probe.decode(request)
        })
        var shown = 0
        let image = await loader.image(for: master, startingWith: .card(for: "a", scale: 2)) { _ in
            shown += 1
            if shown == 2 { gate.signal() }
        }
        #expect(image != nil)
        #expect(shown == 2)
    }

    @Test("A 4K painting shows its prepared 1080p version while it decodes")
    func standInForLargeRequests() throws {
        let screen = CGSize(width: 1920, height: 1080)
        let uhd = try #require(ImageRequest(imageName: "a", size: screen, contentMode: .fill, scale: 2))
        let hd = try #require(ImageRequest(imageName: "a", size: screen, contentMode: .fill, scale: 1))
        let card = try #require(ImageRequest.card(for: "a", scale: 2))
        // Focus prepares exactly the image that opening looks for.
        #expect(ImageRequest.fullHD(for: "a") == hd)
        #expect(uhd.standIn == hd)
        #expect(hd.standIn == nil)
        #expect(card.standIn == nil)
        // A wide work framed on the home screen is broad enough, but not tall enough.
        let framed = try #require(ImageRequest(imageName: "a", size: CGSize(width: 1009, height: 458), contentMode: .fit, scale: 2))
        #expect(framed.pixelWidth > 1920)
        #expect(!framed.isFullScreen && framed.standIn == nil)
        #expect(hd.isFullScreen && uhd.isFullScreen)
    }

    @Test("Large decoded images retain only a small optimistic preview")
    func boundedPreviewSize() async throws {
        let cache = ImageCache()
        let request = try #require(ImageRequest(imageName: "Hopper/Nighthawks", size: CGSize(width: 1920, height: 1080), contentMode: .fill, scale: 1))
        let loader = PaintingImageLoader(cache: cache)
        #expect(await loader.image(for: request) != nil)
        let preview = try #require(cache.preview(for: request.imageName)?.cgImage)
        #expect(max(preview.width, preview.height) <= 640)
        #expect(preview.bytesPerRow * preview.height < 2 * 1024 * 1024)
    }

    @Test("Missing images can be retried instead of caching failures")
    func failureRetry() async throws {
        let probe = DecodeProbe(failFirst: true)
        let loader = PaintingImageLoader(cache: ImageCache(), decode: { probe.decode($0) })
        let request = try #require(ImageRequest(imageName: "retry", size: CGSize(width: 400, height: 225), contentMode: .fit, scale: 1))
        #expect(await loader.image(for: request) == nil)
        #expect(await loader.image(for: request) != nil)
        #expect(probe.count == 2)
    }

    @Test("Fit and fill decode sufficient pixels without materializing native resolution")
    func downsampling() async throws {
        let result = await Task.detached {
            let name = "Hopper/Nighthawks"
            let fit = downsampleImage(named: name, to: CGSize(width: 400, height: 225), contentMode: .fit)
            let fill = downsampleImage(named: name, to: CGSize(width: 400, height: 225), contentMode: .fill)
            return (fit, fill)
        }.value
        let fit = try #require(result.0?.cgImage)
        let fill = try #require(result.1?.cgImage)
        #expect(fit.width <= 401 && fit.height <= 226)
        #expect(fill.width >= 399 && fill.height >= 224)
        #expect(fill.width < 1000 && fill.height < 1000)
        #expect(downsampleImage(named: "missing-artwork", to: CGSize(width: 400, height: 225)) == nil)
        #expect(downsampleImage(named: "Hopper/Nighthawks", to: .zero) == nil)
    }

    @Test("Every clue ships a small JPEG and crops to the original pixel bounds")
    func shippedClues() throws {
        for mystery in Mystery.all {
            let name = "Clue-" + mystery.id
            let url = Bundle.main.url(forResource: name, withExtension: "jpg", subdirectory: "Clues")
                ?? Bundle.main.url(forResource: name, withExtension: "jpg")
            let file = try #require(url)
            let tile = try #require(UIImage(contentsOfFile: file.path)?.cgImage)
            let painting = try #require(mystery.work)
            let master = try shippedSize(of: painting, suffix: "")
            let radius = master.width * mystery.r
            let area = CGRect(x: master.width * mystery.x - radius, y: master.height * mystery.y - radius,
                              width: radius * 2, height: radius * 2).integral
            let piece = try #require(artworkPiece(of: mystery)?.cgImage)
            #expect(CGSize(width: piece.width, height: piece.height) == area.size)
            #expect(tile.width <= piece.width + 48 && tile.height <= piece.height + 48)
        }
    }

    @Test("Every painting ships variants that keep grids and 1080p screens off the master")
    func shippedVariants() throws {
        for painting in PaintingData.shared.allPaintings {
            let master = try shippedSize(of: painting, suffix: "")
            let card = try shippedSize(of: painting, suffix: "-card")
            let hero = try shippedSize(of: painting, suffix: "-hero")
            #expect(card.height >= 576 && card.height < master.height)
            #expect(hero.width >= 1920 && hero.height >= 1088)
            let ratio = try #require(painting.aspectRatio)
            #expect(abs(ratio - master.width / master.height) < 0.001)
            #expect(getImageAspectRatio(for: painting.imageName) == master.width / master.height)

            let request = try #require(ImageRequest.card(for: painting.imageName, scale: 2))
            let decoded = try #require(downsampleImage(named: painting.imageName, to: request.size,
                                                       contentMode: request.contentMode)?.cgImage)
            #expect(decoded.height >= 520 && decoded.height <= 600)
        }
    }

    private func shippedSize(of painting: Painting, suffix: String) throws -> CGSize {
        let url = try #require(artworkFileURL(named: painting.imageName, suffix: suffix),
                               "Missing artwork: \(painting.id)\(suffix)")
        let source = try #require(CGImageSourceCreateWithURL(url as CFURL, nil))
        let properties = try #require(CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any])
        let width = try #require(properties[kCGImagePropertyPixelWidth] as? NSNumber)
        let height = try #require(properties[kCGImagePropertyPixelHeight] as? NSNumber)
        return CGSize(width: width.doubleValue, height: height.doubleValue)
    }

    @Test("1080p screens decode the hero, and 4K screens the master")
    func fullScreenSizes() throws {
        for painting in PaintingData.shared.allPaintings {
            let master = try shippedSize(of: painting, suffix: "")
            let hero = try shippedSize(of: painting, suffix: "-hero")
            let hd = try #require(downsampleImage(named: painting.imageName, to: ImageRequest.heroSize)?.cgImage)
            #expect(CGSize(width: hd.width, height: hd.height) == hero)
            let uhd = try #require(downsampleImage(named: painting.imageName, to: ImageRequest.heroSize, scale: 2)?.cgImage)
            #expect(CGFloat(uhd.width) >= min(3839, master.width) && CGFloat(uhd.height) >= min(2159, master.height))
        }
    }

    @Test("1080p versions do not evict the 4K painting on screen")
    func heroesDoNotEvictFullScreen() throws {
        let cache = ImageCache()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        // Four bytes a pixel, like a decoded JPEG, even on a wide-color screen.
        format.preferredRange = .standard
        let open = try #require(ImageRequest(imageName: "open", size: ImageRequest.heroSize, contentMode: .fill, scale: 2))
        cache.insert(UIGraphicsImageRenderer(size: open.size, format: format).image { _ in }, for: open)
        for index in 0..<6 {
            let hero = try #require(ImageRequest.fullHD(for: "hero-\(index)"))
            cache.insert(UIGraphicsImageRenderer(size: hero.size, format: format).image { _ in }, for: hero)
        }
        #expect(cache.image(for: open) != nil)
        let backdrop = UIGraphicsImageRenderer(size: CGSize(width: 480, height: 270), format: format).image { _ in }
        cache.insertBackdrop(backdrop, for: "open")
        #expect(cache.backdrop(for: "open") === backdrop)
        cache.removeAll()
        #expect(cache.image(for: open) == nil && cache.backdrop(for: "open") == nil)
    }

    @Test("Opening 4K paintings leaves gallery thumbnails cached")
    func fullScreenImagesDoNotEvictCards() throws {
        let cache = ImageCache()
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        func bitmap(_ width: CGFloat, _ height: CGFloat) -> UIImage {
            UIGraphicsImageRenderer(size: CGSize(width: width, height: height), format: format).image { _ in }
        }
        let cards = (0..<12).compactMap { ImageRequest.card(for: "card-\($0)", scale: 2) }
        for request in cards { cache.insert(bitmap(1024, 576), for: request) }
        for index in 0..<3 {
            let request = try #require(ImageRequest(imageName: "full-\(index)", size: CGSize(width: 1920, height: 1080),
                                                    contentMode: .fill, scale: 2))
            cache.insert(bitmap(3840, 2160), for: request)
        }
        #expect(cards.allSatisfy { cache.image(for: $0) != nil })
        cache.removeAll()
        #expect(cards.allSatisfy { cache.image(for: $0) == nil })
    }

    @Test("Folding hue rotation into mesh colors equals filtering the blended frame")
    func hueRotationFoldsIntoControlColors() {
        for degrees in stride(from: -6.0, through: 6.0, by: 1.5) {
            let rotation = HueRotation(degrees: degrees)
            let a = hsbToRGB(SIMD4(0.87, 1, 1, 1)), b = hsbToRGB(SIMD4(0.44, 0.9, 0.7, 1))
            let filtered = rotation.apply(to: a * 0.3 + b * 0.7)
            let folded = rotation.apply(to: a) * 0.3 + rotation.apply(to: b) * 0.7
            #expect((filtered - folded).magnitudeMax < 1e-12)
        }
        let identity = HueRotation(degrees: 0).apply(to: SIMD3(0.2, 0.5, 0.8))
        #expect((identity - SIMD3(0.2, 0.5, 0.8)).magnitudeMax < 0.001)
        #expect(hsbToRGB(SIMD4(1.0 / 3, 1, 1, 1)) == SIMD3(0, 1, 0))
    }

    @Test("Recent items update immediately, deduplicate, persist, and stay bounded")
    func recentItems() throws {
        let suite = "GalleryGlowTests.\(UUID())"
        let defaults = try #require(UserDefaults(suiteName: suite))
        defer { defaults.removePersistentDomain(forName: suite) }
        var notifications = 0
        let store = RecentlyUsedManager(defaults: defaults, notify: { notifications += 1 })
        let extensionReader = RecentlyUsedManager(defaults: defaults, notify: {})
        for index in 0..<12 { store.addGradient(palette: "Gradient \(index)", description: "Test") }
        #expect(store.items.count == 10)
        store.addGradient(palette: "Gradient 5", description: "Updated")
        #expect(store.items.first?.identifier == "Gradient 5")
        #expect(store.items.first?.subtitle == "Updated")
        #expect(store.items.filter { $0.identifier == "Gradient 5" }.count == 1)
        #expect(extensionReader.getRecentItems().first?.identifier == "Gradient 5")
        #expect(notifications == 13)
        #expect(RecentlyUsedManager(defaults: defaults, notify: {}).items == store.items)
        store.clearAll()
        #expect(store.items.isEmpty)
        #expect(extensionReader.getRecentItems().isEmpty)
        defaults.set(Data("bad json".utf8), forKey: "recentlyUsedItems")
        #expect(RecentlyUsedManager(defaults: defaults, notify: {}).items.isEmpty)
    }

    @Test("Top Shelf links parse escaped paths and reject unsupported destinations")
    func links() throws {
        let painting = try #require(GallerySession.selection(for: URL(string: "galleryglow://painting/Hopper%2FNighthawks")!))
        #expect(painting.id == "painting/Hopper/Nighthawks")
        #expect(GallerySession.selection(for: URL(string: "galleryglow://gradient/Ocean%20Blue")!) == .gradient(.oceanBlue))
        #expect(GallerySession.selection(for: URL(string: "galleryglow://painting/missing")!) == nil)
        #expect(GallerySession.selection(for: URL(string: "https://gradient/Aurora")!) == nil)
        let session = GallerySession()
        session.selection = painting
        session.selection = .gradient(.aurora)
        #expect(session.selection?.id == "gradient/Aurora")
        session.selection = nil
        #expect(session.selection == nil)
    }

    @Test("Painting of the Day is deterministic across time and changes at local midnight")
    func dailyPainting() throws {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let start = try #require(calendar.date(from: DateComponents(year: 2026, month: 10, day: 4)))
        let data = PaintingData.shared
        #expect(data.paintingOfTheDay(on: start, calendar: calendar) == data.paintingOfTheDay(on: start.addingTimeInterval(86399), calendar: calendar))
        #expect(data.paintingOfTheDay(on: start, calendar: calendar) != data.paintingOfTheDay(on: start.addingTimeInterval(86400), calendar: calendar))
    }
}

private extension SIMD3 where Scalar == Double {
    var magnitudeMax: Double { Swift.max(abs(x), abs(y), abs(z)) }
}

/// A thread-safe probe exercises real worker scheduling, including overlap.
private final class DecodeProbe: @unchecked Sendable {
    private let lock = NSLock()
    private var calls = 0
    private var active = 0
    private var maximum = 0
    private var mainCalls = 0
    private let failFirst: Bool

    init(failFirst: Bool = false) { self.failFirst = failFirst }
    var count: Int { lock.withLock { calls } }
    var maximumConcurrent: Int { lock.withLock { maximum } }
    var mainThreadDecodes: Int { lock.withLock { mainCalls } }

    func decode(_ request: ImageRequest) -> UIImage? {
        let number = lock.withLock {
            calls += 1
            active += 1
            maximum = max(maximum, active)
            if Thread.isMainThread { mainCalls += 1 }
            return calls
        }
        defer { lock.withLock { active -= 1 } }
        Thread.sleep(forTimeInterval: 0.04)
        if failFirst && number == 1 { return nil }
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: CGSize(width: 8, height: 8), format: format).image { context in
            context.cgContext.setFillColor(UIColor.red.cgColor)
            context.fill(CGRect(x: 0, y: 0, width: 8, height: 8))
        }
    }
}

nonisolated private final class DecodeOrder: @unchecked Sendable {
    private let lock = NSLock()
    private var recorded: [String] = []
    var names: [String] { lock.withLock { recorded } }
    func append(_ name: String) { lock.withLock { recorded.append(name) } }
    /// Gives up after five seconds, so a regression fails instead of hanging.
    func wait(for count: Int) async {
        for _ in 0..<5000 where names.count < count { try? await Task.sleep(for: .milliseconds(1)) }
    }
}
