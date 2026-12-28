import XCTest

/// From choosing a painting to the finished picture, with only the remote.
final class BlankCanvasUITests: XCTestCase {
    @MainActor
    func testPaintingWithTheRemote() throws {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["GALLERY_GLOW_STORE_FIXTURE"] = "owned"
        app.launch()
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 15))
        app.open(URL(string: "galleryglow://canvas")!)
        let remote = XCUIRemote.shared
        XCTAssertTrue(app.buttons["canvas-Monet/Cliffs_at_Pourville"].waitForExistence(timeout: 10))
        attach(app, "paintings")
        remote.press(.select)
        XCTAssertTrue(app.buttons["canvas-evening"].waitForExistence(timeout: 5))
        attach(app, "lengths")
        remote.press(.select)

        // An earlier run may have left a painting on the easel. Cancel has the focus.
        let start = app.buttons["Start “Cliffs at Pourville”"]
        if start.waitForExistence(timeout: 2) {
            for _ in 0..<2 where !start.hasFocus { remote.press(.up) }
            XCTAssertTrue(start.hasFocus)
            remote.press(.select)
        }

        // A bare canvas, then a look ahead and back. The value names a time only after
        // the GPU has finished a frame that went to the screen.
        let viewer = app.descendants(matching: .any)["canvas-viewer"]
        XCTAssertTrue(viewer.waitForExistence(timeout: 10))
        wait(for: "value CONTAINS 'Finishes at'", on: viewer, timeout: 30)
        let bare = try picture(app)
        attach(app, "beginning")
        for _ in 0..<5 { remote.press(.right) }
        wait(for: "value BEGINSWITH 'Looking ahead'", on: viewer)
        Thread.sleep(forTimeInterval: 6)
        XCTAssertGreaterThan(difference(bare, try picture(app)), 20, "No paint on the canvas")
        attach(app, "half way")
        remote.press(.menu)
        wait(for: "value CONTAINS 'Finishes at'", on: viewer)
        Thread.sleep(forTimeInterval: 2)
        XCTAssertLessThan(difference(bare, try picture(app)), 10, "The canvas didn’t come back to now")

        remote.press(.playPause)
        wait(for: "value BEGINSWITH 'Paused'", on: viewer)
        remote.press(.playPause)
        wait(for: "value CONTAINS 'Finishes at'", on: viewer)

        remote.press(.down)
        let finish = app.buttons["Finish it now"]
        XCTAssertTrue(finish.waitForExistence(timeout: 5))
        for _ in 0..<3 where !finish.hasFocus { remote.press(.up) }
        XCTAssertTrue(finish.hasFocus)
        remote.press(.select)
        // Only true once the finished picture itself has been drawn.
        wait(for: "value == 'Finished'", on: viewer, timeout: 60)
        XCTAssertGreaterThan(difference(bare, try picture(app)), 20, "The finished painting isn’t there")
        attach(app, "finished")
        remote.press(.menu)
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 10))
    }

    @MainActor
    private func wait(for format: String, on element: XCUIElement, timeout: TimeInterval = 5) {
        let check = expectation(for: NSPredicate(format: format), evaluatedWith: element)
        XCTAssertEqual(XCTWaiter.wait(for: [check], timeout: timeout), .completed, format)
    }

    /// The upper two fifths of the screen, above the caption, as 32 by 12 pixels.
    @MainActor
    private func picture(_ app: XCUIApplication) throws -> [UInt8] {
        let screen = try XCTUnwrap(app.screenshot().image.cgImage)
        let top = try XCTUnwrap(screen.cropping(to: CGRect(x: 0, y: 0, width: screen.width, height: screen.height * 2 / 5)))
        let context = try XCTUnwrap(CGContext(data: nil, width: 32, height: 12, bitsPerComponent: 8, bytesPerRow: 32 * 4,
                                              space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.noneSkipLast.rawValue))
        context.interpolationQuality = .medium
        context.draw(top, in: CGRect(x: 0, y: 0, width: 32, height: 12))
        let bytes = try XCTUnwrap(context.data)
        return Array(UnsafeRawBufferPointer(start: bytes, count: 32 * 12 * 4))
    }

    /// The average difference of a color, out of 255.
    private func difference(_ a: [UInt8], _ b: [UInt8]) -> Int {
        zip(a, b).map { abs(Int($0) - Int($1)) }.reduce(0, +) / max(1, a.count * 3 / 4)
    }

    @MainActor
    private func attach(_ app: XCUIApplication, _ name: String) {
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = name
        capture.lifetime = .keepAlways
        add(capture)
    }
}
