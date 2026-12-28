import XCTest

/// From choosing a painting to the finished picture, with only the remote.
final class BlankCanvasUITests: XCTestCase {
    @MainActor
    func testPaintingWithTheRemote() {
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
        XCTAssertTrue(app.buttons["canvas-hour"].waitForExistence(timeout: 5))
        attach(app, "lengths")
        remote.press(.select)

        // A bare canvas, then a look ahead and back.
        let viewer = app.descendants(matching: .any)["canvas-viewer"]
        XCTAssertTrue(viewer.waitForExistence(timeout: 10))
        Thread.sleep(forTimeInterval: 4)
        attach(app, "beginning")
        for _ in 0..<5 { remote.press(.right) }
        XCTAssertTrue((viewer.value as? String)?.hasPrefix("Looking ahead") == true)
        Thread.sleep(forTimeInterval: 6)
        attach(app, "half way")
        remote.press(.menu)
        XCTAssertTrue((viewer.value as? String)?.contains("Finishes at") == true)

        remote.press(.playPause)
        XCTAssertTrue((viewer.value as? String)?.hasPrefix("Paused") == true)
        remote.press(.playPause)

        remote.press(.down)
        let finish = app.buttons["Finish it now"]
        XCTAssertTrue(finish.waitForExistence(timeout: 5))
        remote.press(.select)
        let done = NSPredicate(format: "value == 'Finished'")
        XCTAssertEqual(XCTWaiter.wait(for: [expectation(for: done, evaluatedWith: viewer)], timeout: 60), .completed)
        attach(app, "finished")
        remote.press(.menu)
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 10))
    }

    @MainActor
    private func attach(_ app: XCUIApplication, _ name: String) {
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.name = name
        capture.lifetime = .keepAlways
        add(capture)
    }
}
