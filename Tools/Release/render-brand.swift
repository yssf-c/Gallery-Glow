import AppKit
import ImageIO
import UniformTypeIdentifiers

// Website icons for version 1.0. The app icon and Top Shelf come from paint_brand.py.
// Run from the repository root: swift Tools/Release/render-brand.swift
let root = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
func color(_ hex: UInt32) -> NSColor {
    NSColor(srgbRed: CGFloat((hex >> 16) & 255)/255, green: CGFloat((hex >> 8) & 255)/255,
            blue: CGFloat(hex & 255)/255, alpha: 1)
}
let paper = color(0xF5F2E8), ink = color(0x252D26), gold = color(0xDDB350)
let sage = color(0xA4AE86), forest = color(0x485D46)
func rect(_ r: CGRect, _ c: NSColor, radius: CGFloat = 0) {
    c.setFill(); NSBezierPath(roundedRect: r, xRadius: radius, yRadius: radius).fill()
}
func canvas(_ w: Int, _ h: Int, alpha: Bool = false, _ draw: () -> Void) -> NSBitmapImageRep {
    let context = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: w*4,
                            space: CGColorSpace(name: CGColorSpace.sRGB)!,
                            bitmapInfo: (alpha ? CGImageAlphaInfo.premultipliedLast : .noneSkipLast).rawValue)!
    NSGraphicsContext.saveGraphicsState()
    context.translateBy(x: 0, y: CGFloat(h)); context.scaleBy(x: 1, y: -1)
    NSGraphicsContext.current = NSGraphicsContext(cgContext: context, flipped: true)
    draw()
    NSGraphicsContext.restoreGraphicsState()
    return NSBitmapImageRep(cgImage: context.makeImage()!)
}
func save(_ bitmap: NSBitmapImageRep, _ url: URL) throws {
    try bitmap.representation(using: .png, properties: [:])!.write(to: url)
}
// Normalized 100 × 70 framed landscape; front and middle retain genuine alpha.
func mark(_ frame: CGRect, layer: String? = nil) {
    NSGraphicsContext.saveGraphicsState()
    let ctx = NSGraphicsContext.current!.cgContext
    ctx.translateBy(x: frame.minX, y: frame.minY)
    ctx.scaleBy(x: frame.width/100, y: frame.height/70)
    if layer == nil || layer == "Middle" {
        NSGraphicsContext.saveGraphicsState()
        NSBezierPath(roundedRect: CGRect(x: 5, y: 5, width: 90, height: 60), xRadius: 4, yRadius: 4).addClip()
        rect(CGRect(x: 5, y: 5, width: 90, height: 60), color(0xEBE4CD))
        gold.setFill(); NSBezierPath(ovalIn: CGRect(x: 62, y: 13, width: 17, height: 17)).fill()
        let far = NSBezierPath()
        far.move(to: CGPoint(x: 5, y: 47))
        far.curve(to: CGPoint(x: 95, y: 37), controlPoint1: CGPoint(x: 42, y: 7), controlPoint2: CGPoint(x: 49, y: 54))
        far.line(to: CGPoint(x: 95, y: 65)); far.line(to: CGPoint(x: 5, y: 65)); far.close()
        sage.setFill(); far.fill()
        let near = NSBezierPath()
        near.move(to: CGPoint(x: 5, y: 37))
        near.curve(to: CGPoint(x: 95, y: 56), controlPoint1: CGPoint(x: 39, y: 31), controlPoint2: CGPoint(x: 47, y: 72))
        near.line(to: CGPoint(x: 95, y: 65)); near.line(to: CGPoint(x: 5, y: 65)); near.close()
        forest.setFill(); near.fill()
        NSGraphicsContext.restoreGraphicsState()
    }
    if layer == nil || layer == "Front" {
        let rim = NSBezierPath(roundedRect: CGRect(x: 2.5, y: 2.5, width: 95, height: 65), xRadius: 7, yRadius: 7)
        rim.lineWidth = 5; ink.setStroke(); rim.stroke()
        let inner = NSBezierPath(roundedRect: CGRect(x: 6, y: 6, width: 88, height: 58), xRadius: 3, yRadius: 3)
        inner.lineWidth = 1.4; gold.setStroke(); inner.stroke()
    }
    NSGraphicsContext.restoreGraphicsState()
}
func icon(_ w: Int, _ h: Int, layer: String? = nil) -> NSBitmapImageRep {
    canvas(w, h, alpha: layer == "Front" || layer == "Middle") {
        if layer == nil || layer == "Back" {
            NSGradient(starting: color(0xFFFCF4), ending: color(0xDED8C6))!
                .draw(in: CGRect(x: 0, y: 0, width: w, height: h), angle: 75)
        }
        if layer != "Back" {
            let width = min(CGFloat(w)*0.70, CGFloat(h)*1.02), height = min(CGFloat(w)*0.70, CGFloat(h)*1.02)*0.70
            mark(CGRect(x: (CGFloat(w)-width)/2, y: (CGFloat(h)-height)/2, width: width, height: height), layer: layer)
        }
    }
}
// Browser favicons need their own alpha mask; tvOS backgrounds stay opaque.
func favicon(_ size: Int) -> NSBitmapImageRep {
    canvas(size, size, alpha: true) {
        let side = CGFloat(size)
        rect(CGRect(x: 0, y: 0, width: side, height: side), paper, radius: side * 0.26)
        mark(CGRect(x: side * 0.11, y: side * 0.227, width: side * 0.78, height: side * 0.546))
    }
}
let ico = root.appendingPathComponent("docs/favicon.ico")
let destination = CGImageDestinationCreateWithURL(ico as CFURL, UTType.ico.identifier as CFString, 3, nil)!
for size in [16,32,48] { CGImageDestinationAddImage(destination, favicon(size).cgImage!, nil) }
precondition(CGImageDestinationFinalize(destination))
try save(favicon(32), root.appendingPathComponent("docs/favicon-32.png"))
try save(icon(180,180), root.appendingPathComponent("docs/apple-touch-icon.png"))
print("Rendered the website icons.")
