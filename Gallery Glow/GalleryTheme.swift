import QuartzCore
import SwiftUI
import UIKit

enum GalleryTheme {
    // Asset variants resolve against the current system appearance, including
    // changes while the gallery or checkout is already on screen.
    static let paper = Color("GalleryBackground")
    static let ink = Color("GalleryForeground")
    static let secondary = Color("GallerySecondary")
    static let accent = Color(red: 0.94, green: 0.73, blue: 0.17)
    static let onAccent = Color(red: 0.075, green: 0.075, blue: 0.067)
    static let mat = Color("GalleryMount")
    static let surface = Color("GallerySurface")
    static let rule = ink.opacity(0.14)
    static func display(_ size: CGFloat) -> Font { .custom("AvenirNext-DemiBold", size: size) }
    static func wordmark(_ size: CGFloat) -> Font { .custom("HelveticaNeue-Bold", size: size) }
    static func label(_ size: CGFloat = 17) -> Font { .system(size: size, weight: .medium) }
}

struct GalleryBrandIcon: View {
    var size: CGFloat = 42
    var body: some View {
        Image("GalleryBrandIcon")
            .resizable()
            .scaledToFit()
            .frame(width: size, height: size)
            .clipShape(RoundedRectangle(cornerRadius: size * 0.24, style: .continuous))
            .accessibilityHidden(true)
    }
}

struct GalleryRule: View {
    var body: some View { Rectangle().fill(GalleryTheme.rule).frame(height: 1) }
}

struct GalleryEyebrow: View {
    let text: String
    init(_ text: String) { self.text = text }
    var body: some View {
        Text(text.uppercased()).font(GalleryTheme.label(16)).tracking(2)
            .foregroundStyle(GalleryTheme.secondary)
    }
}

struct GallerySectionHeading: View {
    let number: String
    let title: String
    let detail: String
    /// Zero inside a grid that already has the page margins.
    var horizontalPadding: CGFloat = 64
    var body: some View {
        VStack(spacing: 20) {
            HStack(alignment: .firstTextBaseline, spacing: 22) {
                Text(title).font(GalleryTheme.display(42))
                Spacer()
                GalleryEyebrow(detail)
            }
        }
        .foregroundStyle(GalleryTheme.ink)
        .padding(.horizontal, horizontalPadding)
        .accessibilityElement(children: .combine)
        .accessibilityAddTraits(.isHeader)
    }
}

/// A black shadow blurred once, then stretched like a nine-part image on a
/// `CALayer`. Because the shadow lives on an unclipped sublayer rather than an
/// expanded SwiftUI view, it never inflates a button's focus or accessibility frame.
private struct GalleryShadow: UIViewRepresentable {
    struct Artwork {
        let cgImage: CGImage?
        let contentsCenter: CGRect
        let margin: CGFloat

        /// - Parameter height: For surfaces too short to have a uniform middle to
        ///   stretch. The shadow is drawn for this height and only widened.
        init(cornerRadius: CGFloat, radius: CGFloat, height: CGFloat? = nil) {
            // SwiftUI's shadow radius is the standard deviation of its blur, so
            // three of them hold all of it. Past the corner, the edge looks
            // uniform once the blur no longer reaches the curve.
            let margin = radius * 3
            let cap = (margin + cornerRadius * 1.25 + radius * 2).rounded(.up)
            let size = CGSize(width: cap * 2 + 1, height: height.map { $0 + margin * 2 } ?? cap * 2 + 1)
            let format = UIGraphicsImageRendererFormat()
            format.scale = 1
            format.opaque = false
            format.preferredRange = .standard
            let image = UIGraphicsImageRenderer(size: size, format: format).image { context in
                // Fill the shape beside the canvas, so only its shadow is drawn.
                let shape = CGRect(origin: .zero, size: size)
                    .insetBy(dx: margin, dy: margin)
                    .offsetBy(dx: -size.width, dy: 0)
                context.cgContext.setShadow(offset: CGSize(width: size.width, height: 0),
                                            blur: radius * 2, color: UIColor.black.cgColor)
                context.cgContext.setFillColor(UIColor.black.cgColor)
                context.cgContext.addPath(Path(roundedRect: shape, cornerRadius: cornerRadius, style: .continuous).cgPath)
                context.cgContext.fillPath()
            }
            cgImage = image.cgImage
            let verticalCap = height == nil ? cap : 0
            contentsCenter = CGRect(
                x: cap / size.width,
                y: verticalCap / size.height,
                width: (size.width - cap * 2) / size.width,
                height: (size.height - verticalCap * 2) / size.height
            )
            self.margin = margin
        }
    }

    final class HostView: UIView {
        private let shadowLayer = CALayer()
        private var margin: CGFloat = 0

        override init(frame: CGRect) {
            super.init(frame: frame)
            backgroundColor = .clear
            isOpaque = false
            clipsToBounds = false
            isUserInteractionEnabled = false
            isAccessibilityElement = false
            shadowLayer.contentsScale = 1
            layer.addSublayer(shadowLayer)
        }

        @available(*, unavailable)
        required init?(coder: NSCoder) { fatalError() }

        func apply(_ artwork: Artwork) {
            guard margin != artwork.margin || (shadowLayer.contents as AnyObject?) !== artwork.cgImage else { return }
            margin = artwork.margin
            shadowLayer.contents = artwork.cgImage
            shadowLayer.contentsCenter = artwork.contentsCenter
            setNeedsLayout()
        }

        override func layoutSubviews() {
            super.layoutSubviews()
            CATransaction.begin()
            CATransaction.setDisableActions(true)
            shadowLayer.frame = bounds.insetBy(dx: -margin, dy: -margin)
            CATransaction.commit()
        }
    }

    private static let frameArtwork = Artwork(cornerRadius: 32, radius: 16)
    private static let cardArtwork = Artwork(cornerRadius: 34, radius: 18)
    private static let buttonArtwork = Artwork(cornerRadius: 30, radius: 18, height: 64)

    private let artwork: Artwork
    private init(artwork: Artwork) { self.artwork = artwork }

    static var forFrame: GalleryShadow { GalleryShadow(artwork: frameArtwork) }
    static var forCard: GalleryShadow { GalleryShadow(artwork: cardArtwork) }
    static var forButton: GalleryShadow { GalleryShadow(artwork: buttonArtwork) }

    func makeUIView(context: Context) -> HostView {
        let view = HostView()
        view.apply(artwork)
        return view
    }

    func updateUIView(_ view: HostView, context: Context) {
        view.apply(artwork)
    }
}

/// A rounded lacquered frame, an inset mount, and a soft wall shadow.
/// The image remains fitted inside the mount; the frame never crops the work.
struct GalleryFrame<Content: View>: View {
    var inset: CGFloat = 20
    @ViewBuilder let content: Content
    var body: some View {
        content
            .clipShape(RoundedRectangle(cornerRadius: 14, style: .continuous))
            .padding(inset)
            .background(GalleryTheme.mat, in: RoundedRectangle(cornerRadius: 24, style: .continuous))
            .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(.black.opacity(0.16), lineWidth: 1))
            .padding(9)
            .background(
                LinearGradient(colors: [Color(white: 0.25), Color(white: 0.075), Color(white: 0.18)],
                               startPoint: .topLeading, endPoint: .bottomTrailing),
                in: RoundedRectangle(cornerRadius: 32, style: .continuous))
            .background { GalleryShadow.forFrame.opacity(0.16).offset(y: 13) }
            .overlay(RoundedRectangle(cornerRadius: 32).strokeBorder(.white.opacity(0.18), lineWidth: 1))
    }
}

struct GalleryArrow: View {
    var filled = false
    var body: some View {
        Image(systemName: "arrow.up.right")
            .font(.system(size: 22, weight: .medium))
            .frame(width: 56, height: 56)
            .foregroundStyle(filled ? GalleryTheme.onAccent : GalleryTheme.ink)
            .background(filled ? GalleryTheme.accent : GalleryTheme.paper, in: Circle())
    }
}

/// Where a painting's frame lands when it is fitted and centered in a container.
nonisolated private struct FramedPaintingLayout {
    let ratio: CGFloat
    /// The mount and lacquer on both sides of the image.
    let mount: CGFloat

    func imageSize(in container: CGSize) -> CGSize {
        let width = max(1, min(container.width - mount, (container.height - mount) * ratio))
        return CGSize(width: width, height: width / ratio)
    }

    func frameRect(in rect: CGRect) -> CGRect {
        let image = imageSize(in: rect.size)
        let size = CGSize(width: image.width + mount, height: image.height + mount)
        return CGRect(x: rect.midX - size.width / 2, y: rect.midY - size.height / 2,
                      width: size.width, height: size.height)
    }
}

/// Moving focus only recolors the ring. The painting is a separate view that
/// never sees `isFocused`, so its layout and image are left alone.
struct FramedPainting: View {
    let painting: Painting
    var inset: CGFloat = 22
    var isFocused = false

    var body: some View {
        let layout = FramedPaintingLayout(
            ratio: painting.aspectRatio.map { CGFloat($0) } ?? getImageAspectRatio(for: painting.imageName) ?? 1.6,
            mount: (inset + 9) * 2)
        FramedPaintingContent(imageName: painting.imageName, inset: inset, layout: layout,
                              decodeMode: painting.shouldFillScreen ? .fill : .fit)
            .overlay {
                FramedPaintingRing(layout: layout)
                    .stroke(isFocused ? GalleryTheme.accent : Color.clear, lineWidth: 4)
            }
    }
}

private struct FramedPaintingContent: View {
    let imageName: String
    let inset: CGFloat
    let layout: FramedPaintingLayout
    let decodeMode: ContentMode

    var body: some View {
        GeometryReader { geometry in
            let image = layout.imageSize(in: geometry.size)
            GalleryFrame(inset: inset) {
                // Every framed painting shares one bitmap with prefetch and the
                // 1080p full-screen view: the shipped 1080p hero, unresampled.
                PaintingImage(imageName, contentMode: .fit, targetSize: ImageRequest.heroSize,
                              targetScale: 1, decodeMode: decodeMode)
                    .frame(width: image.width, height: image.height)
            }
            .frame(width: geometry.size.width, height: geometry.size.height)
        }
    }
}

/// The centerline of a 4-point ring whose outer edge is 7 points off the frame.
private struct FramedPaintingRing: Shape {
    let layout: FramedPaintingLayout

    nonisolated func path(in rect: CGRect) -> Path {
        Path(roundedRect: layout.frameRect(in: rect).insetBy(dx: -5, dy: -5),
             cornerRadius: 37, style: .continuous)
    }
}

/// Frame focus is drawn around the artwork itself, without tvOS's default
/// lifted white background around the entire image-and-caption layout.
struct GalleryArtworkButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label
            .contentShape(Rectangle())
            .opacity(configuration.isPressed ? 0.92 : 1)
    }
}

/// A restrained focus treatment that remains obvious from across the room.
struct GalleryButtonStyle: ButtonStyle {
    var prominent = false
    var card = false
    func makeBody(configuration: Configuration) -> some View {
        Surface(configuration: configuration, prominent: prominent, card: card)
    }
    private struct Surface: View {
        let configuration: Configuration
        let prominent: Bool
        let card: Bool
        @Environment(\.isFocused) private var isFocused
        @Environment(\.isEnabled) private var isEnabled
        @Environment(\.accessibilityReduceMotion) private var reduceMotion
        var body: some View {
            configuration.label
                .foregroundStyle(prominent ? GalleryTheme.onAccent : GalleryTheme.ink)
                .padding(.horizontal, card ? 0 : 26)
                .padding(.vertical, card ? 0 : 19)
                .background(prominent ? GalleryTheme.accent : GalleryTheme.surface,
                            in: RoundedRectangle(cornerRadius: card ? 34 : 30, style: .continuous))
                // Focus only fades a finished image in and out.
                .background {
                    (card ? GalleryShadow.forCard : GalleryShadow.forButton)
                        .opacity(isFocused ? 0.12 : 0)
                        .offset(y: 8)
                }
                .overlay {
                    RoundedRectangle(cornerRadius: card ? 40 : 36, style: .continuous)
                        .strokeBorder(isFocused ? GalleryTheme.ink : Color.clear, lineWidth: 3)
                        .padding(-7)
                }
                .scaleEffect(configuration.isPressed ? 0.99 : (isFocused ? 1.018 : 1))
                .opacity(isEnabled ? 1 : 0.55)
                .animation(reduceMotion ? nil : .easeOut(duration: 0.18), value: isFocused)
        }
    }
}
