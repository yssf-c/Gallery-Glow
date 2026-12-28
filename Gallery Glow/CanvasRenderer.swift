import Metal
import MetalKit
import QuartzCore
import SwiftUI
import UIKit

/// Everything a painting needs on the GPU before the first stroke.
nonisolated struct CanvasMaterials: @unchecked Sendable {
    let film: StrokeFilm
    let strokes: any MTLBuffer
    let brush: any MTLTexture
    let artwork: any MTLTexture
    let strokePipeline: any MTLRenderPipelineState
    let screenPipeline: any MTLRenderPipelineState

    enum Failure: Error { case unavailable }

    /// Reads, checks and unpacks off the main thread. A 4K artwork takes a moment.
    /// `width` is the width of the screen, so the artwork is never drawn smaller
    /// than it is loaded and needs no mipmaps.
    @concurrent static func load(_ painting: Painting, width: Int, device: any MTLDevice) async throws -> CanvasMaterials {
        var film = try StrokeFilm.load(painting.id)
        try Task.checkCancellation()
        guard let brushURL = Bundle.main.url(forResource: "Canvas_Brush", withExtension: "bin", subdirectory: "Canvases")
                ?? Bundle.main.url(forResource: "Canvas_Brush", withExtension: "bin"),
              let image = downsampleImage(named: painting.imageName, to: CGSize(width: width, height: width * 9 / 16))?.cgImage,
              let queue = device.makeCommandQueue(),
              let strokes = film.values.withUnsafeBytes({ bytes in
                  bytes.baseAddress.flatMap { device.makeBuffer(bytes: $0, length: bytes.count, options: .storageModeShared) }
              }) else { throw Failure.unavailable }
        film.releaseValues()
        try Task.checkCancellation()
        // The colors stay as they are in the file, like the strokes and the screen.
        let artwork = try await MTKTextureLoader(device: device).newTexture(cgImage: image, options: [
            .SRGB: NSNumber(value: false),
            .generateMipmaps: NSNumber(value: false),
            .textureUsage: NSNumber(value: MTLTextureUsage.shaderRead.rawValue),
        ])
        try Task.checkCancellation()
        let brush = try brushTexture(Data(contentsOf: brushURL), device: device, queue: queue)
        let pipelines = try Self.pipelines(device)
        return CanvasMaterials(film: film, strokes: strokes, brush: brush, artwork: artwork,
                               strokePipeline: pipelines.stroke, screenPipeline: pipelines.screen)
    }

    /// Compiling them can take a while the first time, so it never happens during layout.
    private static func pipelines(_ device: any MTLDevice) throws -> (stroke: any MTLRenderPipelineState, screen: any MTLRenderPipelineState) {
        guard let library = device.makeDefaultLibrary(),
              let strokes = library.makeFunction(name: "canvasStrokeVertex"), let paint = library.makeFunction(name: "canvasStrokeFragment"),
              let screen = library.makeFunction(name: "canvasScreenVertex"), let light = library.makeFunction(name: "canvasScreenFragment")
        else { throw Failure.unavailable }
        let brush = MTLRenderPipelineDescriptor()
        brush.vertexFunction = strokes
        brush.fragmentFunction = paint
        for (index, format) in [MTLPixelFormat.rgba8Unorm, .rg8Unorm].enumerated() {
            guard let attachment = brush.colorAttachments[index] else { throw Failure.unavailable }
            attachment.pixelFormat = format
            // Both canvases use the opacity of the paint.
            attachment.isBlendingEnabled = true
            attachment.sourceRGBBlendFactor = .sourceAlpha
            attachment.destinationRGBBlendFactor = .oneMinusSourceAlpha
            attachment.sourceAlphaBlendFactor = .zero
            attachment.destinationAlphaBlendFactor = .one
        }
        let show = MTLRenderPipelineDescriptor()
        show.vertexFunction = screen
        show.fragmentFunction = light
        show.colorAttachments[0]?.pixelFormat = .bgra8Unorm
        return (try device.makeRenderPipelineState(descriptor: brush), try device.makeRenderPipelineState(descriptor: show))
    }

    private static func brushTexture(_ data: Data, device: any MTLDevice, queue: any MTLCommandQueue) throws -> any MTLTexture {
        let side = 512
        let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: .rgba8Unorm, width: side, height: side, mipmapped: true)
        descriptor.usage = .shaderRead
        guard data.count == side * side * 4, let texture = device.makeTexture(descriptor: descriptor),
              let commands = queue.makeCommandBuffer(), let blit = commands.makeBlitCommandEncoder() else { throw Failure.unavailable }
        data.withUnsafeBytes { bytes in
            guard let base = bytes.baseAddress else { return }
            texture.replace(region: MTLRegionMake2D(0, 0, side, side), mipmapLevel: 0, withBytes: base, bytesPerRow: side * 4)
        }
        blit.generateMipmaps(for: texture)
        blit.endEncoding()
        commands.commit()
        // Another queue draws with it, so be sure it is ready.
        commands.waitUntilCompleted()
        guard commands.status == .completed else { throw Failure.unavailable }
        return texture
    }
}

/// Metal calls back on its own thread, so this closure must not belong to the main actor.
/// Says whether the GPU did the work.
nonisolated private func whenCompleted(_ commands: any MTLCommandBuffer, _ action: @escaping @Sendable (Bool) -> Void) {
    commands.addCompletedHandler { action($0.status == .completed) }
}

/// Says whether the picture reached the screen or was dropped on the way. Call before presenting.
nonisolated private func whenPresented(_ drawable: any MTLDrawable, by commands: any MTLCommandBuffer, _ action: @escaping @Sendable (Bool) -> Void) {
    #if targetEnvironment(simulator)
    // The simulator has no display to ask.
    whenCompleted(commands, action)
    #else
    drawable.addPresentedHandler { action($0.presentedTime > 0) }
    #endif
}

/// One step toward a goal, landing on it exactly.
nonisolated private func approach<Value: BinaryFloatingPoint>(_ goal: Value, from here: Value, by most: Value) -> Value {
    if abs(goal - here) <= most { return goal }
    return goal > here ? here + most : here - most
}

/// Matches `CanvasStrokeUniforms` in BlankCanvas.metal.
nonisolated private struct CanvasStrokeUniforms {
    var frame: SIMD4<Float>
    var range: SIMD2<Float>
    var scale: Float
    var unused: Float = 0
}

/// Matches `CanvasScreenUniforms` in BlankCanvas.metal.
nonisolated private struct CanvasScreenUniforms {
    var frame: SIMD4<Float>
    var size: SIMD2<Float>
    var settle: Float
    var fade: Float
}

/// Keeps the painting so far in a texture and only ever adds new strokes to it, so
/// a frame costs the same after six hours as after six seconds.
@MainActor
final class CanvasRenderer {
    /// A canvas: its color, and the height and thickness of the paint.
    final class Layer {
        let paint: any MTLTexture
        let body: any MTLTexture
        /// Nil until it has been primed.
        var position: CanvasPosition?

        init?(device: any MTLDevice, width: Int, height: Int) {
            func texture(_ format: MTLPixelFormat) -> (any MTLTexture)? {
                let descriptor = MTLTextureDescriptor.texture2DDescriptor(pixelFormat: format, width: width, height: height, mipmapped: false)
                descriptor.usage = [.renderTarget, .shaderRead]
                descriptor.storageMode = .private
                return device.makeTexture(descriptor: descriptor)
            }
            guard let paint = texture(.rgba8Unorm), let body = texture(.rg8Unorm) else { return nil }
            self.paint = paint
            self.body = body
        }

        nonisolated deinit {}
    }

    static let device: (any MTLDevice)? = MTLCreateSystemDefaultDevice()

    let materials: CanvasMaterials
    let width: Int
    let height: Int
    private let queue: any MTLCommandQueue
    private let frame: SIMD4<Float>

    var film: StrokeFilm { materials.film }

    init?(materials: CanvasMaterials, width: Int, height: Int) {
        guard let queue = Self.device?.makeCommandQueue() else { return nil }
        self.materials = materials
        self.width = width
        self.height = height
        self.queue = queue
        let part = materials.film.frame
        frame = SIMD4(part.x, part.y, part.width, part.height)
    }

    nonisolated deinit {}

    func makeLayer() -> Layer? {
        Self.device.flatMap { Layer(device: $0, width: width, height: height) }
    }

    func makeCommands() throws -> any MTLCommandBuffer {
        guard let commands = queue.makeCommandBuffer() else { throw CanvasMaterials.Failure.unavailable }
        return commands
    }

    /// Adds strokes until the layer reaches `goal`, or until about `screens` of paint.
    /// Returns whether it got there. Going back starts again from a primed canvas.
    /// Throws rather than count paint that was never put down.
    @discardableResult
    func paint(_ layer: Layer, to goal: CanvasPosition, upTo screens: Float, in commands: any MTLCommandBuffer) throws -> Bool {
        let isFresh = layer.position.map { goal < $0 } ?? true
        let from = isFresh ? .bare : layer.position ?? .bare
        let work = film.draws(from: from, to: goal, upTo: screens)
        guard isFresh || !work.draws.isEmpty else { return true }
        let pass = MTLRenderPassDescriptor()
        for (index, texture) in [layer.paint, layer.body].enumerated() {
            guard let attachment = pass.colorAttachments[index] else { throw CanvasMaterials.Failure.unavailable }
            attachment.texture = texture
            attachment.loadAction = isFresh ? .clear : .load
            attachment.storeAction = .store
        }
        // Primed linen.
        pass.colorAttachments[0]?.clearColor = MTLClearColor(red: 0.905, green: 0.880, blue: 0.825, alpha: 1)
        pass.colorAttachments[1]?.clearColor = MTLClearColor(red: 0, green: 0, blue: 0, alpha: 1)
        guard let encoder = commands.makeRenderCommandEncoder(descriptor: pass) else { throw CanvasMaterials.Failure.unavailable }
        encoder.setRenderPipelineState(materials.strokePipeline)
        encoder.setFragmentTexture(materials.brush, index: 0)
        encoder.setFragmentTexture(materials.artwork, index: 1)
        for draw in work.draws {
            var uniforms = CanvasStrokeUniforms(frame: frame, range: SIMD2(draw.from, draw.to), scale: Float(width) / StrokeFilm.units)
            encoder.setFragmentBytes(&uniforms, length: MemoryLayout<CanvasStrokeUniforms>.stride, index: 0)
            // An offset rather than a base instance, which Apple TV HD doesn't have.
            encoder.setVertexBuffer(materials.strokes, offset: draw.first * StrokeFilm.floatsPerStroke * MemoryLayout<Float>.stride, index: 0)
            encoder.drawPrimitives(type: .triangleStrip, vertexStart: 0, vertexCount: 50, instanceCount: draw.count)
        }
        encoder.endEncoding()
        layer.position = work.reached
        return work.reached == goal
    }

    func copy(_ source: Layer, to target: Layer, in commands: any MTLCommandBuffer) throws {
        guard let blit = commands.makeBlitCommandEncoder() else { throw CanvasMaterials.Failure.unavailable }
        blit.copy(from: source.paint, to: target.paint)
        blit.copy(from: source.body, to: target.body)
        blit.endEncoding()
        target.position = source.position
    }

    func show(_ layer: Layer, fadingTo next: Layer? = nil, by fade: Float = 0, settle: Float, on texture: any MTLTexture, in commands: any MTLCommandBuffer) throws {
        let pass = MTLRenderPassDescriptor()
        pass.colorAttachments[0]?.texture = texture
        pass.colorAttachments[0]?.loadAction = .dontCare
        pass.colorAttachments[0]?.storeAction = .store
        guard let encoder = commands.makeRenderCommandEncoder(descriptor: pass) else { throw CanvasMaterials.Failure.unavailable }
        let other = next ?? layer
        encoder.setRenderPipelineState(materials.screenPipeline)
        for (index, texture) in [layer.paint, layer.body, materials.brush, materials.artwork, other.paint, other.body].enumerated() {
            encoder.setFragmentTexture(texture, index: index)
        }
        var uniforms = CanvasScreenUniforms(frame: frame, size: SIMD2(Float(width), Float(height)), settle: settle, fade: next == nil ? 0 : fade)
        encoder.setFragmentBytes(&uniforms, length: MemoryLayout<CanvasScreenUniforms>.stride, index: 0)
        encoder.drawPrimitives(type: .triangle, vertexStart: 0, vertexCount: 3)
        encoder.endEncoding()
    }
}

// MARK: - On screen

/// What the canvas should show. A new value is the only thing SwiftUI ever sends.
nonisolated struct CanvasScene: Equatable {
    var session: CanvasSession
    var peek: Double?
    var isActive: Bool
    var reduceMotion: Bool
    /// Changes when someone sets the clock, so a sleeping canvas looks at the time again.
    var clockRevision = 0
}

/// What the GPU has drawn. `seen` is a finished picture that the display says it showed.
nonisolated enum CanvasShowing: Equatable { case painting, finished, seen }

struct CanvasSurface: UIViewRepresentable {
    let materials: CanvasMaterials
    let scene: CanvasScene
    /// The first picture is up, or a finished one is, or no longer is.
    var onShow: (CanvasShowing) -> Void = { _ in }
    /// The GPU could not do it.
    var onFailure: () -> Void = {}

    func makeUIView(context: Context) -> CanvasSurfaceView {
        let view = CanvasSurfaceView(materials: materials)
        view.onShow = onShow
        view.onFailure = onFailure
        return view
    }

    func updateUIView(_ view: CanvasSurfaceView, context: Context) { view.scene = scene }

    static func dismantleUIView(_ view: CanvasSurfaceView, coordinator: ()) { view.stop() }
}

/// Wakes for each stroke and sleeps between them. In a six-hour session most
/// moments draw nothing at all.
final class CanvasSurfaceView: UIView {
    override class var layerClass: AnyClass { CAMetalLayer.self }

    var onShow: (CanvasShowing) -> Void = { _ in }
    var onFailure: () -> Void = {}
    var scene: CanvasScene? {
        didSet {
            guard scene != oldValue else { return }
            sceneChanged(from: oldValue)
        }
    }

    private let materials: CanvasMaterials
    private var renderer: CanvasRenderer?
    /// The canvas on screen. With Reduce Motion, the passage that is fading out.
    private var front: CanvasRenderer.Layer?
    /// The present while looking ahead, and nothing otherwise: at 4K a canvas takes
    /// 50 MB. With Reduce Motion, the passage fading in.
    private var back: CanvasRenderer.Layer?
    /// With Reduce Motion, how much of `back` is on screen, and when that was drawn.
    private var blend: (share: Double, at: CFTimeInterval)?
    private var isPresentKept = false
    private var isRewinding = false
    /// How far the picture on screen had settled, so the very last step is shown too.
    private var shownSettle: Float = -1
    /// When the look ahead began to fade back to the present.
    private var returnBegan: CFTimeInterval?
    /// Travels toward the moment asked for, so jumps play as a quick burst of work.
    private var shown: Double?
    private var journey: (from: Double, to: Double, begin: CFTimeInterval, length: CFTimeInterval)?
    private var link: CADisplayLink?
    private var alarm: Task<Void, Never>?
    private var framesInFlight = 0
    private var needsShow = true
    private var showing: CanvasShowing?
    private var display = CanvasDisplay()
    /// Counts the pictures, because only the newest one matters.
    private var newest = 0

    init(materials: CanvasMaterials) {
        self.materials = materials
        super.init(frame: .zero)
        isOpaque = true
        backgroundColor = UIColor(red: 0.905, green: 0.880, blue: 0.825, alpha: 1)
        isUserInteractionEnabled = false
        isAccessibilityElement = false
        guard let metal = layer as? CAMetalLayer else { return }
        metal.device = CanvasRenderer.device
        metal.pixelFormat = .bgra8Unorm
        metal.colorspace = CGColorSpace(name: CGColorSpace.sRGB)
        metal.framebufferOnly = true
        // One on screen and two on the way, so asking for the next never makes the main
        // thread wait. They are the size of the screen: 25 MB on an Apple TV HD, where the
        // whole canvas takes about 75 MB, and 100 MB at 4K, where there is far more memory.
        metal.maximumDrawableCount = 3
        metal.allowsNextDrawableTimeout = true
    }

    @available(*, unavailable)
    required init?(coder: NSCoder) { fatalError() }

    func stop() {
        link?.invalidate()
        link = nil
        alarm?.cancel()
        alarm = nil
        display = CanvasDisplay()
    }

    override func didMoveToWindow() {
        super.didMoveToWindow()
        if window == nil { stop() } else { setNeedsLayout() }
    }

    override func layoutSubviews() {
        super.layoutSubviews()
        guard let window, bounds.width > 0, bounds.height > 0, let metal = layer as? CAMetalLayer else { return }
        // The strokes cover a 16:9 picture, like the screen.
        let scale = min(window.screen.nativeScale, 3840 / bounds.width)
        let size = CGSize(width: (bounds.width * scale).rounded(), height: (bounds.height * scale).rounded())
        // The layer may have taken the new size before this runs, so ask the renderer too.
        let (width, height) = (Int(size.width), Int(size.height))
        guard renderer?.width != width || renderer?.height != height || metal.drawableSize != size else { wake(); return }
        contentScaleFactor = scale
        metal.drawableSize = size
        renderer = CanvasRenderer(materials: materials, width: width, height: height)
        front = renderer?.makeLayer()
        back = nil
        blend = nil
        isPresentKept = false
        isRewinding = false
        returnBegan = nil
        newest += 1
        guard front != nil else { return fail() }
        wake()
    }

    private func fail() {
        stop()
        // Layout and updates must finish before SwiftUI hears about it.
        Task { [weak self] in self?.onFailure() }
    }

    // MARK: Waking and sleeping

    private func sceneChanged(from old: CanvasScene?) {
        guard let scene else { return }
        display = CanvasDisplay()
        if scene.reduceMotion != old?.reduceMotion {
            // The second canvas means something else in the other mode.
            back = nil
            blend = nil
            isPresentKept = false
            returnBegan = nil
            journey = nil
        }
        if scene.isActive { wake() } else { stop() }
    }

    private func wake() {
        alarm?.cancel()
        alarm = nil
        needsShow = true
        guard scene?.isActive == true, renderer != nil, window != nil, link == nil else { return }
        let link = CADisplayLink(target: self, selector: #selector(tick(_:)))
        link.preferredFrameRateRange = CAFrameRateRange(minimum: 24, maximum: 30, preferred: 30)
        link.add(to: .main, forMode: .common)
        self.link = link
    }

    private func sleep(for seconds: TimeInterval) {
        guard seconds > 0.12 else { return }
        link?.invalidate()
        link = nil
        alarm?.cancel()
        guard seconds.isFinite else { return }
        alarm = Task { [weak self] in
            // Wake a little early, then let the display set the pace. A minute at most,
            // because the wait doesn't notice when someone sets the clock.
            do { try await Task.sleep(for: .seconds(min(seconds - 0.03, 60))) } catch { return }
            guard let self else { return }
            // This gap was only a pause between strokes. There is nothing to catch up on.
            shown = scene.map { $0.peek ?? $0.session.progress(at: Date()) }
            wake()
        }
    }

    // MARK: Drawing

    @objc private func tick(_ sender: CADisplayLink) {
        // Never queue work faster than the GPU finishes it.
        guard let scene, scene.isActive, let renderer, let front, framesInFlight < 2 else { return }
        do {
            if scene.reduceMotion { try fade(scene, renderer, front) } else { try work(scene, renderer, front) }
        } catch {
            fail()
        }
    }

    /// Strokes appear one by one.
    private func work(_ scene: CanvasScene, _ renderer: CanvasRenderer, _ front: CanvasRenderer.Layer) throws {
        let commands = try renderer.makeCommands()
        let film = renderer.film, now = Date(), length = scene.session.duration
        let present = scene.session.progress(at: now)

        // Keep the present aside before looking ahead, and put it back afterwards.
        if scene.peek != nil, !isPresentKept, shown != nil {
            if back == nil { back = renderer.makeLayer() }
            if let back { try renderer.copy(front, to: back, in: commands); isPresentKept = true }
        } else if scene.peek == nil, isPresentKept, let back {
            // The painting went on meanwhile. Catch up out of sight, then fade to it.
            let position = film.position(at: present, lasting: length).keeping(back.position)
            guard try renderer.paint(back, to: position, upTo: 3, in: commands) else {
                return finish(commands)
            }
            let clock = CACurrentMediaTime(), began = returnBegan ?? clock
            returnBegan = began
            let share = min(1, (clock - began) / 0.6)
            if share < 1 {
                let (from, to) = (film.settling(at: shown ?? present), film.settling(at: present))
                let settle = from + (to - from) * Float(share)
                return try show(settle, commands) { texture in
                    try renderer.show(front, fadingTo: back, by: Float(share), settle: settle, on: texture, in: commands)
                }
            }
            // The commands keep the old canvas until the GPU has finished with it.
            self.front = back
            self.back = nil
            isPresentKept = false
            finish(commands)
            shown = present
            journey = nil
            needsShow = true
            returnBegan = nil
            return
        }
        returnBegan = nil

        let goal = scene.peek ?? present
        let progress = travel(to: goal, now: CACurrentMediaTime())
        let position = film.position(at: progress, lasting: length).keeping(front.position)
        // Coming back from further ahead: start from the present, not from nothing.
        if isPresentKept, let back, let kept = back.position, let here = front.position, position < here, kept <= position {
            try renderer.copy(back, to: front, in: commands)
            isRewinding = true
        }
        let before = front.position
        let isThere = try renderer.paint(front, to: position, upTo: 3, in: commands)
        if isThere { isRewinding = false }
        let settle = film.settling(at: progress)
        // Looking back a step appears at once, without the strokes in between.
        let hasNews = !isRewinding && (needsShow || front.position != before || settle != shownSettle)
        if hasNews {
            try show(settle, isWhole: isThere, commands) { texture in
                try renderer.show(front, settle: settle, on: texture, in: commands)
            }
        } else {
            finish(commands)
        }
        guard isThere, journey == nil, !needsShow else { return }
        if scene.peek != nil || scene.session.isPaused || progress >= 1 { return sleep(for: .infinity) }
        if progress >= film.settle {
            // Several hundred steps are far finer than the eye can follow.
            return sleep(for: (1 - film.settle) * length / 600)
        }
        guard let next = film.nextChange(after: progress, lasting: length) else {
            return sleep(for: (film.settle - progress) * length)
        }
        if next > progress { sleep(for: (next - progress) * length) }
    }

    /// Follows the clock, but crosses a gap in a second or two rather than at once.
    private func travel(to goal: Double, now: CFTimeInterval) -> Double {
        let here = shown ?? 0
        if let journey, abs(journey.to - goal) < 0.01 {
            let t = min(1, (now - journey.begin) / journey.length)
            let eased = t * t * (3 - 2 * t)
            shown = journey.from + (goal - journey.from) * eased
            if t >= 1 { self.journey = nil }
        } else if goal - here > 0.004, goal - here > 3 / max(1, scene?.session.duration ?? 1) {
            journey = (here, goal, now, 0.8 + 2.4 * (goal - here).squareRoot())
            shown = here
        } else {
            journey = nil
            shown = goal
        }
        return shown ?? goal
    }

    /// Reduce Motion: whole passages fade in, and nothing moves. A jump, such as looking
    /// ahead, is a slow fade too: one canvas is always hidden before it is painted on.
    private func fade(_ scene: CanvasScene, _ renderer: CanvasRenderer, _ front: CanvasRenderer.Layer) throws {
        let commands = try renderer.makeCommands()
        if back == nil { back = renderer.makeLayer() }
        guard let back else { throw CanvasMaterials.Failure.unavailable }
        let film = renderer.film, length = scene.session.duration, clock = CACurrentMediaTime()
        let progress = scene.peek ?? scene.session.progress(at: Date())
        let passage = film.passage(at: progress)
        let (first, last) = (film.position(at: passage.lowerBound, lasting: length), film.position(at: passage.upperBound, lasting: length))
        shown = progress

        guard let blend else {
            // Nothing is on screen yet, so both can be painted straight away.
            if try renderer.paint(front, to: first, upTo: 3, in: commands), try renderer.paint(back, to: last, upTo: 3, in: commands) {
                self.blend = (0, clock)
                shownSettle = film.settling(at: progress)
            }
            return finish(commands)
        }

        // Where the fade is going: into this passage, or out of an older one.
        let part = (progress - passage.lowerBound) / max(1e-9, passage.upperBound - passage.lowerBound)
        let isHere = front.position == first && back.position == last
        let goal: Double
        if isHere {
            goal = part * part * (3 - 2 * part)
        } else if front.position == first {
            goal = 0
        } else {
            goal = back.position == first || blend.share >= 0.5 ? 1 : 0
        }
        if !isHere, blend.share == goal {
            if goal == 1 {
                // The canvas that faded in is the one to go on from.
                swap(&self.front, &self.back)
                self.blend = (0, clock)
                return finish(commands)
            }
            // The back is hidden now. It becomes the start of this passage, or its end.
            try renderer.paint(back, to: front.position == first ? last : first, upTo: 3, in: commands)
            self.blend = (0, clock)
            return finish(commands)
        }

        // No fade is ever faster than a second and a half, whatever was asked for.
        let most = min(0.1, max(0, clock - blend.at)) / 1.5
        let share = approach(goal, from: blend.share, by: most)
        let settleGoal = film.settling(at: progress)
        let settle = approach(settleGoal, from: shownSettle, by: Float(most))
        self.blend = (share, clock)
        try show(settle, isWhole: isHere && share == goal, commands) { texture in
            try renderer.show(front, fadingTo: back, by: Float(share), settle: settle, on: texture, in: commands)
        }
        guard isHere, share == goal, settle == settleGoal, !needsShow else { return }
        let isStill = scene.peek != nil || scene.session.isPaused || progress >= 1
        sleep(for: isStill ? .infinity : max(0.13, min(1, (passage.upperBound - passage.lowerBound) * length / 200)))
    }

    /// Puts a picture on the screen. It is a finished one only if the paint has settled in
    /// what is really drawn, and nothing is still being painted or fading.
    private func show(_ settle: Float, isWhole: Bool = true, _ commands: any MTLCommandBuffer, _ encode: (any MTLTexture) throws -> Void) throws {
        shownSettle = settle
        guard let drawable = (layer as? CAMetalLayer)?.nextDrawable() else {
            needsShow = true
            guard display.mayMiss(at: CACurrentMediaTime()) else { throw CanvasMaterials.Failure.unavailable }
            return finish(commands)
        }
        try encode(drawable.texture)
        display.found()
        needsShow = false
        newest += 1
        let isFinished = isWhole && settle >= 1
        whenPresented(drawable, by: commands) { [weak self, newest] isSeen in
            Task { @MainActor [weak self] in self?.presented(newest, isFinished: isFinished, isSeen) }
        }
        commands.present(drawable)
        finish(commands, showing: isFinished ? .finished : .painting)
    }

    private func finish(_ commands: any MTLCommandBuffer, showing: CanvasShowing? = nil) {
        framesInFlight += 1
        whenCompleted(commands) { [weak self] isDone in
            Task { @MainActor [weak self] in self?.completed(showing, isDone) }
        }
        commands.commit()
    }

    private func completed(_ drawn: CanvasShowing?, _ isDone: Bool) {
        framesInFlight -= 1
        guard window != nil else { return }
        guard isDone else {
            // An app that just left the screen may not use the GPU. The canvas has lost
            // some paint, so start it again on return. On screen it is a real failure.
            if scene?.isActive == true { return fail() }
            renderer = nil
            setNeedsLayout()
            return
        }
        // The display may have been quicker to say so.
        guard let drawn, !(drawn == .finished && showing == .seen) else { return }
        report(drawn)
    }

    /// The canvas sleeps after its last picture, so one that was dropped has to be drawn again.
    private func presented(_ picture: Int, isFinished: Bool, _ isSeen: Bool) {
        guard window != nil, picture == newest else { return }
        if isSeen {
            display.showed()
            if isFinished { report(.seen) }
        } else if display.mayRepeat() {
            wake()
        }
    }

    private func report(_ new: CanvasShowing) {
        guard new != showing else { return }
        showing = new
        onShow(new)
    }
}
