//
//  ImageExtensions.swift
//  Gallery Glow
//
//  Created by Youssef Chouay on 2025-12-28.
//

import Foundation
import ImageIO
import os
import SwiftUI
import UIKit

// MARK: - Artwork Files

/// Where a painting ships in the bundle. Artwork is stored as plain files, so a
/// size can be picked from its header and decoded straight to the pixels needed.
/// `suffix` selects a size: "-card", "-hero", or "" for the master.
nonisolated func artworkFileURL(named imageName: String, suffix: String = "") -> URL? {
    let resource = imageName.replacingOccurrences(of: "/", with: "_") + suffix
    for type in ["heic", "jpg"] {
        // Xcode may keep the Artworks folder or flatten it into the bundle root.
        if let url = Bundle.main.url(forResource: resource, withExtension: type, subdirectory: "Artworks")
            ?? Bundle.main.url(forResource: resource, withExtension: type) {
            return url
        }
    }
    return nil
}

/// An artwork file whose header has been read. No pixels are decoded until asked.
nonisolated private struct ArtworkFile {
    private let source: CGImageSource
    /// The size as displayed, after any EXIF rotation.
    let pixelSize: CGSize
    private let isUpright: Bool

    init?(url: URL) {
        let options = [kCGImageSourceShouldCache: false] as CFDictionary
        guard let source = CGImageSourceCreateWithURL(url as CFURL, options),
              let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, options) as? [CFString: Any],
              let width = (properties[kCGImagePropertyPixelWidth] as? NSNumber)?.doubleValue,
              let height = (properties[kCGImagePropertyPixelHeight] as? NSNumber)?.doubleValue,
              width > 0, height > 0 else { return nil }
        let orientation = (properties[kCGImagePropertyOrientation] as? NSNumber)?.intValue ?? 1
        self.source = source
        isUpright = orientation == 1
        // Orientations 5 to 8 are quarter turns.
        pixelSize = orientation >= 5 ? CGSize(width: height, height: width) : CGSize(width: width, height: height)
    }

    /// Every pixel, decoded now rather than on the main thread at first draw.
    func fullImage() -> UIImage? {
        // Only the thumbnail path applies EXIF rotation.
        guard isUpright else { return thumbnail(maxPixelSize: max(pixelSize.width, pixelSize.height)) }
        let options = [kCGImageSourceShouldCacheImmediately: true] as CFDictionary
        return CGImageSourceCreateImageAtIndex(source, 0, options).map { UIImage(cgImage: $0) }
    }

    /// Decoded straight to a smaller size, without a full-resolution bitmap.
    func thumbnail(maxPixelSize: CGFloat) -> UIImage? {
        let options = [
            kCGImageSourceCreateThumbnailFromImageAlways: true,
            kCGImageSourceCreateThumbnailWithTransform: true,
            kCGImageSourceShouldCacheImmediately: true,
            kCGImageSourceThumbnailMaxPixelSize: max(1, Int(maxPixelSize.rounded(.up)))
        ] as [CFString: Any] as CFDictionary
        return CGImageSourceCreateThumbnailAtIndex(source, 0, options).map { UIImage(cgImage: $0) }
    }
}

nonisolated private let artworkLog = OSLog(subsystem: "com.galleryglow", category: .pointsOfInterest)

/// Tools/Art/clues.py copies the original JPEG blocks around each clue. Trim
/// the padding after decoding so the visible pixels keep their neighbors.
nonisolated func artworkPiece(of mystery: Mystery) -> UIImage? {
    let id = OSSignpostID(log: artworkLog)
    os_signpost(.begin, log: artworkLog, name: "Mystery crop", signpostID: id)
    defer { os_signpost(.end, log: artworkLog, name: "Mystery crop", signpostID: id) }
    guard let master = artworkFileURL(named: mystery.painting).flatMap({ ArtworkFile(url: $0) }) else { return nil }
    let width = master.pixelSize.width, radius = width * mystery.r
    let area = CGRect(x: width * mystery.x - radius, y: master.pixelSize.height * mystery.y - radius,
                      width: radius * 2, height: radius * 2).integral
    let name = "Clue-" + mystery.id
    let url = Bundle.main.url(forResource: name, withExtension: "jpg", subdirectory: "Clues")
        ?? Bundle.main.url(forResource: name, withExtension: "jpg")
    func paddedCrop() -> CGImage? {
        guard let url, let tile = ArtworkFile(url: url)?.fullImage()?.cgImage else { return nil }
        func origin(_ value: CGFloat) -> CGFloat { max(0, (floor(value / 16) - 1) * 16) }
        let local = area.offsetBy(dx: -origin(area.minX), dy: -origin(area.minY))
        guard CGRect(x: 0, y: 0, width: tile.width, height: tile.height).contains(local) else { return nil }
        return tile.cropping(to: local)
    }
    let tile = paddedCrop()
    if tile == nil {
        os_signpost(.event, log: artworkLog, name: "Missing clue tile", signpostID: id)
    }
    guard let crop = tile ?? master.fullImage()?.cgImage?.cropping(to: area),
          let context = CGContext(data: nil, width: crop.width, height: crop.height, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpace(name: CGColorSpace.displayP3) ?? CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue) else { return nil }
    context.draw(crop, in: CGRect(x: 0, y: 0, width: crop.width, height: crop.height))
    return context.makeImage().map { UIImage(cgImage: $0) }
}

// MARK: - Aspect Ratio

/// Fallback for artwork outside the catalog. Catalog paintings carry their own
/// `aspectRatio`, so view bodies never touch image files. Reads only the header.
nonisolated func getImageAspectRatio(for imageName: String) -> CGFloat? {
    guard let size = artworkFileURL(named: imageName).flatMap({ ArtworkFile(url: $0) })?.pixelSize else { return nil }
    return size.width / size.height
}

nonisolated extension Painting {
    /// Width over height as presented full screen.
    var resolvedAspectRatio: CGFloat {
        forceFullScreen ? 16.0 / 9.0
            : (aspectRatio.map { CGFloat($0) } ?? getImageAspectRatio(for: imageName) ?? 1.0)
    }

    /// Whether full screen fills the display. Works close to 16:9 are cropped
    /// slightly to avoid black bars; the rest are fitted.
    var shouldFillScreen: Bool {
        let screen: CGFloat = 16.0 / 9.0
        return forceFullScreen || abs(resolvedAspectRatio - screen) / screen < 0.15
    }
}

// MARK: - Image Downsampling

/// Decode an image at its display size instead of full resolution.
///
/// The target is computed from the frame the image will occupy *and* the content
/// mode: with `.fill`, an image whose aspect ratio differs from the frame must be
/// decoded large enough that its short side covers the frame — sizing by the long
/// side alone produces an undersized bitmap that gets upscaled on screen (blurry
/// thumbnails). The decoded size is capped at the image's native resolution.
nonisolated func downsampleImage(
    named imageName: String,
    to pointSize: CGSize,
    contentMode: ContentMode = .fill,
    scale: CGFloat = 1.0
) -> UIImage? {
    guard pointSize.width.isFinite, pointSize.height.isFinite, scale.isFinite,
          pointSize.width > 0, pointSize.height > 0, scale > 0 else { return nil }
    let target = CGSize(width: pointSize.width * scale, height: pointSize.height * scale)
    guard let file = smallestArtwork(named: imageName, covering: target, contentMode: contentMode) else { return nil }

    let factor = downsampleScaleFactor(imagePixelSize: file.pixelSize, targetPixelSize: target, contentMode: contentMode)
    // At or near the target size, resampling reads every pixel anyway and then
    // costs a second pass, for no visible gain.
    if factor > 0.85 { return file.fullImage() }
    return file.thumbnail(maxPixelSize: (max(file.pixelSize.width, file.pixelSize.height) * factor).rounded())
}

/// How much the image must be scaled so it covers (`.fill`) or fits (`.fit`) the
/// target. Never returns more than 1 — decoding above native resolution wastes
/// memory without adding detail.
nonisolated func downsampleScaleFactor(
    imagePixelSize: CGSize,
    targetPixelSize: CGSize,
    contentMode: ContentMode
) -> CGFloat {
    guard imagePixelSize.width > 0, imagePixelSize.height > 0,
          targetPixelSize.width > 0, targetPixelSize.height > 0 else {
        return 1
    }
    let widthRatio = targetPixelSize.width / imagePixelSize.width
    let heightRatio = targetPixelSize.height / imagePixelSize.height
    let factor = contentMode == .fill
        ? max(widthRatio, heightRatio)
        : min(widthRatio, heightRatio)
    return min(factor, 1)
}

/// Every artwork ships in three sizes, so a grid never decodes a 9-megapixel
/// master to fill a thumbnail. `Tools/Art/prepare.py` generates the smaller two.
nonisolated private let artworkSuffixes = ["-card", "-hero", ""]

/// The smallest shipped size that covers the target without upscaling, or the
/// largest one there is. Compares headers only.
nonisolated private func smallestArtwork(
    named imageName: String, covering target: CGSize, contentMode: ContentMode
) -> ArtworkFile? {
    var largest: ArtworkFile?
    for suffix in artworkSuffixes {
        guard let file = artworkFileURL(named: imageName, suffix: suffix).flatMap({ ArtworkFile(url: $0) }) else { continue }
        let widthRatio = target.width / file.pixelSize.width
        let heightRatio = target.height / file.pixelSize.height
        let needed = contentMode == .fill ? max(widthRatio, heightRatio) : min(widthRatio, heightRatio)
        if needed <= 1 { return file }
        largest = file
    }
    return largest
}

// MARK: - Requests and cache

/// Pixel dimensions are part of identity. Small layout fluctuations share one
/// decode, and Retina requests can never reuse a lower-resolution cache entry.
nonisolated struct ImageRequest: Hashable, Sendable {
    let imageName: String
    let pixelWidth: Int
    let pixelHeight: Int
    let fillsFrame: Bool

    init?(imageName: String, size: CGSize, contentMode: ContentMode, scale: CGFloat) {
        guard size.width.isFinite, size.height.isFinite, scale.isFinite,
              size.width > 0, size.height > 0, scale > 0 else { return nil }
        self.imageName = imageName
        pixelWidth = Self.snapped(size.width * scale)
        pixelHeight = Self.snapped(size.height * scale)
        fillsFrame = contentMode == .fill
    }

    /// TV dimensions stay exact, so a full-screen request never asks for more
    /// than the screen shows. Anything else rounds up to a multiple of 64.
    private static func snapped(_ pixels: CGFloat) -> Int {
        for exact in [1080, 1920, 2160, 3840] where abs(pixels - CGFloat(exact)) < 0.5 { return exact }
        // Bound malformed requests, while allowing native 4K output.
        return Int(min(8192, ceil(pixels / 64) * 64))
    }

    var size: CGSize { CGSize(width: pixelWidth, height: pixelHeight) }
    var contentMode: ContentMode { fillsFrame ? .fill : .fit }
    /// One shared bitmap per painting for every grid. A narrow `.fill` target
    /// means "cover this height", so the whole painting is decoded uncropped.
    static let cardSize = CGSize(width: 64, height: 260)
    static func card(for imageName: String, scale: CGFloat) -> ImageRequest? {
        ImageRequest(imageName: imageName, size: cardSize, contentMode: .fill, scale: scale)
    }

    static let heroSize = CGSize(width: 1920, height: 1080)
    /// Covers a 1080p screen, or stands in for a moment on a 4K one.
    static func fullHD(for imageName: String, contentMode: ContentMode = .fill) -> ImageRequest? {
        ImageRequest(imageName: imageName, size: heroSize, contentMode: contentMode, scale: 1)
    }
    /// Whether this covers a whole screen. A wide framed work can be as broad as a
    /// 1080p screen without being as tall.
    var isFullScreen: Bool { pixelWidth >= 1920 && pixelHeight >= 1080 }
    /// The quicker version to show while a 4K one decodes.
    var standIn: ImageRequest? {
        isFullScreen && pixelWidth > 1920 ? Self.fullHD(for: imageName, contentMode: contentMode) : nil
    }

    var cacheKey: String { "\(imageName)_\(pixelWidth)x\(pixelHeight)_\(fillsFrame)" }
}

/// NSCache synchronizes access internally. Previews have their own small budget
/// so a full-screen image cannot evict every thumbnail needed for navigation.
nonisolated final class ImageCache: @unchecked Sendable {
    static let shared = ImageCache()
    private let images = NSCache<NSString, UIImage>()
    /// A 4K bitmap is 32 to 42 MB. Sharing a budget with thumbnails would evict
    /// the whole gallery each time a painting opens. This has room for one of
    /// them. 1080p versions live in `images`, so focusing or framing another
    /// painting cannot evict the 4K one.
    private let fullScreen = NSCache<NSString, UIImage>()
    private let previews = NSCache<NSString, UIImage>()
    /// Small, already blurred bitmaps shown behind paintings that do not fill the screen.
    private let backdrops = NSCache<NSString, UIImage>()

    init() {
        // Every card in the collection, plus a few 1080p versions of 8 to 10 MB.
        images.totalCostLimit = 76 * 1024 * 1024
        images.countLimit = 80
        fullScreen.totalCostLimit = 48 * 1024 * 1024
        fullScreen.countLimit = 4
        // Card-sized previews are the same objects held by `images`.
        previews.totalCostLimit = 48 * 1024 * 1024
        previews.countLimit = 40
        backdrops.totalCostLimit = 8 * 1024 * 1024
        backdrops.countLimit = 8
    }

    private func store(for request: ImageRequest) -> NSCache<NSString, UIImage> {
        request.isFullScreen && request.pixelWidth > 1920 ? fullScreen : images
    }

    func image(for request: ImageRequest) -> UIImage? {
        store(for: request).object(forKey: request.cacheKey as NSString)
    }

    func preview(for imageName: String) -> UIImage? {
        previews.object(forKey: imageName as NSString)
    }

    func backdrop(for imageName: String) -> UIImage? {
        backdrops.object(forKey: imageName as NSString)
    }

    func insertBackdrop(_ image: UIImage, for imageName: String) {
        backdrops.setObject(image, forKey: imageName as NSString, cost: Self.cost(of: image))
    }

    func insert(_ image: UIImage, for request: ImageRequest) {
        let cost = Self.cost(of: image)
        store(for: request).setObject(image, forKey: request.cacheKey as NSString, cost: cost)
        if cost <= 4 * 1024 * 1024 {
            previews.setObject(image, forKey: request.imageName as NSString, cost: cost)
        } else if preview(for: request.imageName) == nil,
                  let preview = Self.smallPreview(of: image, named: request.imageName) {
            previews.setObject(preview, forKey: request.imageName as NSString, cost: Self.cost(of: preview))
        }
    }

    /// Decodes the shipped card, which is far quicker than resizing a 4K bitmap
    /// and does not hold up the decode that is waiting to be shown.
    private static func smallPreview(of image: UIImage, named imageName: String) -> UIImage? {
        if let card = artworkFileURL(named: imageName, suffix: "-card").flatMap({ ArtworkFile(url: $0) }),
           let preview = card.thumbnail(maxPixelSize: 640) {
            return preview
        }
        let ratio = 640 / max(image.size.width, image.size.height)
        return image.preparingThumbnail(of: CGSize(width: image.size.width * ratio, height: image.size.height * ratio))
    }

    private static func cost(of image: UIImage) -> Int {
        image.cgImage.map { $0.bytesPerRow * $0.height }
            ?? Int(image.size.width * image.size.height * image.scale * image.scale * 4)
    }

    func removeAll() {
        images.removeAllObjects()
        fullScreen.removeAllObjects()
        previews.removeAllObjects()
        backdrops.removeAllObjects()
    }
}

/// Decides once whether a queued decode runs or is abandoned, so a caller leaving
/// just as the decode starts can never cancel work that is already under way.
nonisolated private final class DecodeTicket: @unchecked Sendable {
    private enum State { case queued, started, abandoned }
    private let lock = NSLock()
    private var state = State.queued

    func start() -> Bool { move(to: .started) }
    func abandon() -> Bool { move(to: .abandoned) }

    private func move(to next: State) -> Bool {
        lock.withLock {
            guard state == .queued else { return false }
            state = next
            return true
        }
    }
}

/// Coalesces identical requests and bounds how many decode at once, however many
/// lazy-grid cells SwiftUI creates. Thumbnails and full-screen paintings queue
/// separately, so neither waits behind the other. A decode nobody wants anymore
/// is dropped if it has not started; one under way finishes and is cached.
actor PaintingImageLoader {
    static let shared = PaintingImageLoader(showsSmallerFirst: true)
    /// A 4K screen shows the card, then the 1080p version, while the master decodes.
    nonisolated let showsSmallerFirst: Bool
    nonisolated let cache: ImageCache
    private let thumbnailQueue = OperationQueue()
    private let fullScreenQueue = OperationQueue()
    private let decode: @Sendable (ImageRequest) -> UIImage?
    private var inFlight: [ImageRequest: SharedDecode] = [:]

    nonisolated private struct SharedDecode {
        let ticket: DecodeTicket
        let operation: BlockOperation
        var waiters: [UUID: CheckedContinuation<UIImage?, Never>] = [:]
    }

    init(cache: ImageCache = .shared, showsSmallerFirst: Bool = false,
         decode: @escaping @Sendable (ImageRequest) -> UIImage? = { request in
             downsampleImage(named: request.imageName, to: request.size,
                             contentMode: request.contentMode)
         }) {
        self.cache = cache
        self.showsSmallerFirst = showsSmallerFirst
        self.decode = decode
        thumbnailQueue.name = "com.galleryglow.thumbnail-decoding"
        thumbnailQueue.maxConcurrentOperationCount = 4
        thumbnailQueue.qualityOfService = .userInitiated
        fullScreenQueue.name = "com.galleryglow.full-screen-decoding"
        fullScreenQueue.maxConcurrentOperationCount = 2
        fullScreenQueue.qualityOfService = .userInitiated
    }

    /// Returns nil if the artwork cannot be decoded, or as soon as the calling
    /// task is cancelled. Other callers waiting for the same image are unaffected.
    func image(for request: ImageRequest, isPrefetch: Bool = false,
               priority: Operation.QueuePriority? = nil) async -> UIImage? {
        guard !Task.isCancelled else { return nil }
        if let image = cache.image(for: request) { return image }
        // Something the viewer selected goes ahead of offscreen work from rapid
        // scrolling. Speculative work waits for everything on screen.
        let priority = priority ?? (isPrefetch ? .low : (request.pixelWidth >= 1280 ? .veryHigh : .normal))
        let waiter = UUID()
        return await withTaskCancellationHandler {
            await withCheckedContinuation { continuation in
                // A cancellation from here on reaches `leave` after this caller has joined.
                guard !Task.isCancelled else { return continuation.resume(returning: nil) }
                join(request, as: waiter, priority: priority, continuation)
            }
        } onCancel: {
            Task { await self.leave(request, as: waiter) }
        }
    }

    private func join(_ request: ImageRequest, as waiter: UUID, priority: Operation.QueuePriority,
                      _ continuation: CheckedContinuation<UIImage?, Never>) {
        if let work = inFlight[request] {
            inFlight[request]?.waiters[waiter] = continuation
            // Selecting a painting that is still waiting to be prefetched.
            if priority.rawValue > work.operation.queuePriority.rawValue { work.operation.queuePriority = priority }
            return
        }
        let ticket = DecodeTicket()
        let operation = BlockOperation { [decode, cache] in
            guard ticket.start() else { return }
            let id = OSSignpostID(log: artworkLog)
            os_signpost(.begin, log: artworkLog, name: "Artwork decode", signpostID: id,
                        "%ld x %ld", request.pixelWidth, request.pixelHeight)
            let image = autoreleasepool {
                let image = decode(request)
                if let image { cache.insert(image, for: request) }
                return image
            }
            os_signpost(.end, log: artworkLog, name: "Artwork decode", signpostID: id)
            Task(priority: .userInitiated) { await self.finish(request, with: image) }
        }
        operation.queuePriority = priority
        inFlight[request] = SharedDecode(ticket: ticket, operation: operation, waiters: [waiter: continuation])
        (request.pixelWidth >= 1920 ? fullScreenQueue : thumbnailQueue).addOperation(operation)
    }

    /// Work that has started stays in `inFlight`, so a new caller joins it
    /// instead of decoding the same image again.
    private func leave(_ request: ImageRequest, as waiter: UUID) {
        guard let continuation = inFlight[request]?.waiters.removeValue(forKey: waiter) else { return }
        continuation.resume(returning: nil)
        guard let work = inFlight[request], work.waiters.isEmpty, work.ticket.abandon() else { return }
        work.operation.cancel()
        inFlight[request] = nil
    }

    private func finish(_ request: ImageRequest, with image: UIImage?) {
        guard let work = inFlight.removeValue(forKey: request) else { return }
        for continuation in work.waiters.values { continuation.resume(returning: image) }
    }

    /// Loads `request` and meanwhile shows whichever quicker versions finish
    /// first. The final image never waits for them, and none is shown after it.
    nonisolated func image(for request: ImageRequest, startingWith card: ImageRequest?,
                           show: @escaping @MainActor (UIImage) -> Void) async -> UIImage? {
        guard showsSmallerFirst else { return await image(for: request) }
        let smaller = Task { @MainActor in
            for candidate in [card, request.standIn].compactMap({ $0 })
            where candidate != request && cache.image(for: request) == nil {
                // Ahead of queued grid cells: the viewer is waiting for this one.
                guard let image = await image(for: candidate, priority: .veryHigh), !Task.isCancelled else { continue }
                show(image)
            }
        }
        return await withTaskCancellationHandler {
            let image = await image(for: request)
            smaller.cancel()
            return image
        } onCancel: {
            smaller.cancel()
        }
    }
}

// MARK: - PaintingImage View

struct PaintingImage: View {
    let imageName: String
    let contentMode: ContentMode
    let targetSize: CGSize?
    let targetScale: CGFloat?
    let decodeMode: ContentMode
    let motion: LivingArt?
    let detail: CloseLook?
    let allowsRetry: Bool
    let loader: PaintingImageLoader
    let onFailureChange: (Bool) -> Void

    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @State private var loaded: Loaded?
    @State private var failedRequest: ImageRequest?
    @State private var showProgress = false
    @State private var isOnScreen = false
    @State private var attempt = 0
    @FocusState private var retryHasFocus: Bool

    private struct Loaded {
        let image: UIImage
        let imageName: String
        /// Nil for a smaller version shown while the requested one decodes.
        let request: ImageRequest?
    }

    private struct LoadID: Equatable {
        let request: ImageRequest?
        let attempt: Int
        /// Loads again if the cache drops an image this view still shows.
        let isReady: Bool
    }

    private static let memoryWarnings =
        NotificationCenter.default.publisher(for: UIApplication.didReceiveMemoryWarningNotification)

    /// `targetSize` fixes the decode size, otherwise the view measures itself.
    /// `targetScale` replaces the display scale, for artwork that needs no more.
    init(_ imageName: String, contentMode: ContentMode = .fill,
         targetSize: CGSize? = nil, targetScale: CGFloat? = nil, decodeMode: ContentMode? = nil,
         allowsRetry: Bool = false,
         loader: PaintingImageLoader = .shared, motion: LivingArt? = nil, detail: CloseLook? = nil,
         onFailureChange: @escaping (Bool) -> Void = { _ in }) {
        self.imageName = imageName
        self.contentMode = contentMode
        self.targetSize = targetSize
        self.targetScale = targetScale
        self.decodeMode = decodeMode ?? contentMode
        self.motion = motion
        self.detail = detail
        self.allowsRetry = allowsRetry
        self.loader = loader
        self.onFailureChange = onFailureChange
    }

    var body: some View {
        if let targetSize {
            // Takes the offered space and aligns overflow like GeometryReader,
            // without its extra layout pass in every grid cell.
            Color.clear.overlay(alignment: .topLeading) { artwork(decodedFor: targetSize) }
        } else {
            GeometryReader { geometry in artwork(decodedFor: geometry.size) }
        }
    }

    @ViewBuilder
    private func artwork(decodedFor size: CGSize) -> some View {
        let request = ImageRequest(imageName: imageName, size: size,
                                   contentMode: decodeMode, scale: targetScale ?? displayScale)
        let cached = request.flatMap { loader.cache.image(for: $0) }
        let image = cached
            ?? (loaded?.imageName == imageName ? loaded?.image : nil)
            ?? request.flatMap { $0.standIn }.flatMap { loader.cache.image(for: $0) }
            ?? loader.cache.preview(for: imageName)
        let isReady = request != nil && (cached != nil || loaded?.request == request)
        let failed = request != nil && !isReady && failedRequest == request

        ZStack {
            if image == nil { Color(white: 0.12) }
            if let image {
                // Move only the painting. Retry buttons, captions and the
                // color-matched backdrop stay in screen coordinates.
                let pose = detail?.transform(image: image.size, screen: size, fills: contentMode == .fill)
                Image(uiImage: image)
                    .resizable()
                    .accessibilityLabel("Artwork")
                    .accessibilityIdentifier("artwork-\(imageName)")
                    .aspectRatio(contentMode: contentMode)
                    .modifier(PaintingMotion(art: isReady ? motion : nil))
                    .scaleEffect(pose?.scale ?? 1)
                    .offset(pose?.offset ?? .zero)
                    .animation(reduceMotion ? nil : .easeInOut(duration: 0.75), value: detail)
                    // Animate only changes to this painting. Stepping from a
                    // detail into a new painting starts at its full framing.
                    .id(imageName)
                    .frame(maxWidth: .infinity, maxHeight: .infinity)
            }
            if failed {
                VStack(spacing: 12) {
                    Image(systemName: "photo.artframe")
                    Text("Artwork unavailable")
                        .font(.callout)
                    if allowsRetry {
                        Button("Try Again") { attempt += 1 }
                            .focused($retryHasFocus)
                            .defaultFocus($retryHasFocus, true)
                    }
                }
                .padding(24)
                .background(.regularMaterial, in: RoundedRectangle(cornerRadius: 16))
            } else if image == nil && showProgress {
                ProgressView("Loading artwork")
            }
        }
        .onChange(of: failed) { _, failed in
            onFailureChange(failed)
            retryHasFocus = failed && allowsRetry
        }
        .task(id: LoadID(request: request, attempt: attempt, isReady: isReady)) {
            guard let request else { return }
            if isReady {
                // NSCache can evict in the background; keep full-screen artwork pinned
                // while it stays mounted, while grid cells keep the zero-write fast path.
                if allowsRetry, loaded?.request != request, let image {
                    loaded = Loaded(image: image, imageName: imageName, request: request)
                }
                return
            }
            await load(request, isBlank: image == nil)
        }
        .onAppear { isOnScreen = true }
        .onDisappear {
            // A lazy grid keeps the state of cells scrolled far out of view. The
            // cache decides which of their bitmaps are worth keeping.
            isOnScreen = false
            loaded = nil
        }
        .onReceive(Self.memoryWarnings) { _ in
            if !isOnScreen {
                loaded = nil
            } else if isReady, let image {
                // The cache is about to be emptied. This bitmap is on screen and
                // cannot be freed, so hold it rather than blank and decode it again.
                loaded = Loaded(image: image, imageName: imageName, request: request)
            }
        }
    }

    private func load(_ request: ImageRequest, isBlank: Bool) async {
        if failedRequest != nil { failedRequest = nil }
        if showProgress { showProgress = false }
        // Avoid flashing a spinner for fast, local cache/asset loads.
        let progress = isBlank ? Task {
            try? await Task.sleep(for: .milliseconds(150))
            if !Task.isCancelled { showProgress = true }
        } : nil
        defer { progress?.cancel() }

        // Skip the card when something is already on screen.
        let card = isBlank ? ImageRequest.card(for: request.imageName, scale: displayScale) : nil
        let image = await loader.image(for: request, startingWith: card) { smaller in
            loaded = Loaded(image: smaller, imageName: request.imageName, request: nil)
        }
        guard !Task.isCancelled else { return }
        if let image {
            withAnimation(reduceMotion ? nil : .easeIn(duration: 0.15)) {
                loaded = Loaded(image: image, imageName: request.imageName, request: request)
            }
        } else {
            failedRequest = request
        }
    }
}

// MARK: - Prefetching

nonisolated private struct PrefetchesArtworkKey: EnvironmentKey {
    static let defaultValue = false
}

extension EnvironmentValues {
    /// Whether focusing a painting may decode it full screen ahead of a click.
    /// Off for locked works, whose click leads to the store instead.
    nonisolated var prefetchesArtwork: Bool {
        get { self[PrefetchesArtworkKey.self] }
        set { self[PrefetchesArtworkKey.self] = newValue }
    }
}

/// Place behind a focusable painting. Resting on it decodes the 1080p version, so
/// opening it is sharp from the first frame. A 4K screen then swaps in the master.
/// Preparing masters instead would hold 35 MB or more for every painting focused.
struct FullScreenPrefetch: View {
    let painting: Painting
    /// For work that is free to open, such as the painting of the day.
    var alwaysEnabled = false
    @Environment(\.isFocused) private var isFocused
    @Environment(\.prefetchesArtwork) private var isEnabled
    @Environment(GallerySession.self) private var session: GallerySession?

    /// Must match what the full-screen view asks for, or the work is wasted.
    static func request(for painting: Painting) -> ImageRequest? {
        ImageRequest.fullHD(for: painting.imageName, contentMode: painting.shouldFillScreen ? .fill : .fit)
    }

    var body: some View {
        let isActive = isFocused && (alwaysEnabled || isEnabled || session?.purchases.isUnlocked == true)
        Color.clear
            .accessibilityHidden(true)
            // The featured painting can change at midnight while it has focus.
            .task(id: isActive ? painting.imageName : nil) {
                guard isActive else { return }
                // Ignore works the viewer is only scrolling past.
                do { try await Task.sleep(for: .milliseconds(300)) } catch { return }
                guard let request = Self.request(for: painting) else { return }
                _ = await PaintingImageLoader.shared.image(for: request, isPrefetch: true)
            }
    }
}
