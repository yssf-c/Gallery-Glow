//
//  AppStoreScreenshotTests.swift
//  Gallery GlowTests
//
//  Renders key screens to native-resolution PNGs for the App Store listing.
//  Hosted unit tests run inside the app process, so views can be
//  presented in the real window and snapshotted.
//  Output: /tmp/gg-shots/*.png
//

import Testing
import SwiftUI
import UIKit
@testable import Gallery_Glow

struct AppStoreScreenshotTests {

    @Test("Render App Store screenshots", .enabled(if: ProcessInfo.processInfo.environment["GALLERY_GLOW_SCREENSHOTS"] == "1"))
    @MainActor
    func renderAppStoreScreenshots() async throws {
        let data = PaintingData.shared

        func painting(_ imageName: String) -> Painting? {
            data.allPaintings.first { $0.imageName == imageName }
        }

        var screens: [(String, AnyView)] = []

        let purchases = PurchaseManager(store: PurchaseUITestStore(scenario: "success"))
        await purchases.prepare()
        screens.append(("01-gallery-home", AnyView(ContentView(session: GallerySession(purchases: purchases)))))
        if let venus = painting("Botticelli/Birth_of_Venus") {
            screens.append(("08-lifetime-pass", AnyView(PaywallView(purchases: purchases, painting: venus, onClose: {}))))
        }

        if let p = painting("Michelangelo/Creation_of_Adam") {
            screens.append(("02-creation-of-adam", AnyView(ScreensaverView(painting: p))))
        }
        if let p = painting("Hokusai/Fine_Wind_Clear_Weather") {
            screens.append(("03-red-fuji", AnyView(ScreensaverView(painting: p))))
        }
        if let p = painting("Botticelli/Birth_of_Venus") {
            screens.append(("04-birth-of-venus", AnyView(ScreensaverView(painting: p))))
        }
        if let monet = data.artists.first(where: { $0.name.contains("Monet") }) {
            screens.append(("06-artist-monet", AnyView(
                NavigationStack { ArtistView(artist: monet) { _ in } }
            )))
        }
        screens.append(("07-gradient-aurora", AnyView(GradientScreensaverView(palette: .aurora))))

        let scene = try #require(UIApplication.shared.connectedScenes.first as? UIWindowScene)
        let window = try #require(scene.windows.first)
        let originalRoot = window.rootViewController
        let live = "gallery.livePainting"
        let prefersLive = UserDefaults.standard.bool(forKey: live)
        let timeZone = NSTimeZone.default
        UserDefaults.standard.set(false, forKey: live)
        window.overrideUserInterfaceStyle = .dark
        defer {
            window.rootViewController = originalRoot
            window.overrideUserInterfaceStyle = .unspecified
            UserDefaults.standard.set(prefersLive, forKey: live)
            NSTimeZone.default = timeZone
        }

        let outputDir = URL(fileURLWithPath: ProcessInfo.processInfo.environment["GALLERY_GLOW_SCREENSHOT_DIR"] ?? "/tmp/gg-shots")
        try FileManager.default.createDirectory(at: outputDir, withIntermediateDirectories: true)

        func capture(_ name: String) throws {
            let renderer = UIGraphicsImageRenderer(size: window.bounds.size)
            let image = renderer.image { _ in
                window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
            }
            let png = try #require(image.pngData())
            try png.write(to: outputDir.appendingPathComponent("\(name).png"))
        }

        for (name, view) in screens {
            window.rootViewController = UIHostingController(rootView: view)
            // Let images decode and the viewer's controls hide, which takes five seconds.
            try await Task.sleep(for: .seconds(7))
            try capture(name)
        }

        // Live follows the Apple TV clock, so choose a time zone where it is late afternoon.
        let andes = try #require(painting("Church/Heart_of_the_Andes"))
        let now = Int(Date().timeIntervalSince1970) % 86_400
        let offset = (16 * 3600 + 1800 - now + 43_200 + 86_400) % 86_400 - 43_200
        NSTimeZone.default = try #require(TimeZone(secondsFromGMT: offset))
        UserDefaults.standard.set(true, forKey: live)
        window.rootViewController = UIHostingController(
            rootView: ScreensaverView(painting: andes).environment(\.scenePhase, .active)
        )
        try await Task.sleep(for: .seconds(4))
        try capture("05-live-andes")
        // The controls hide after five seconds. Keep a clean frame to inspect the falls.
        try await Task.sleep(for: .seconds(3))
        try capture("live-andes-clean")
    }
}
