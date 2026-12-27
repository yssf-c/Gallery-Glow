import XCTest

/// "Where is this?" from the first piece to the second, with only the remote.
final class WhereIsThisUITests: XCTestCase {
    @MainActor
    func testFindingAPieceWithTheRemote() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["GALLERY_GLOW_STORE_FIXTURE"] = "owned"
        // An argument stands in for the saved list, and nothing can replace it.
        app.launchArguments += ["-gallery.casebook.found", ""]
        app.launch()
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 15))
        app.open(URL(string: "galleryglow://casebook/all")!)
        let remote = XCUIRemote.shared
        let clue = app.staticTexts["casebook-clue"]
        XCTAssertTrue(clue.waitForExistence(timeout: 10))
        attach(app, "wall")

        // Wrong paintings are ruled out and the wall stays. The first case hangs
        // sixth, so the remote goes down one row and right twice.
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["casebook-message"].label.hasPrefix("It isn’t in"))
        remote.press(.down)
        remote.press(.right)
        remote.press(.right)
        remote.press(.select)
        let canvas = app.descendants(matching: .any)["casebook-canvas"]
        XCTAssertTrue(canvas.waitForExistence(timeout: 5))
        XCTAssertEqual(canvas.label, "Nighthawks")
        attach(app, "canvas")

        // From its resting place to the cash register: four left and two up.
        remote.press(.select)
        XCTAssertEqual(app.staticTexts["casebook-message"].label, "Not in this part.")
        for _ in 0..<4 { remote.press(.left) }
        for _ in 0..<2 { remote.press(.up) }
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["casebook-found"].waitForExistence(timeout: 5))
        attach(app, "found")

        // The next piece starts on a new wall, and three hints open its painting.
        remote.press(.select)
        XCTAssertTrue(clue.waitForExistence(timeout: 5))
        for _ in 0..<3 { remote.press(.playPause) }
        XCTAssertTrue(canvas.waitForExistence(timeout: 5))
        for _ in 0..<3 { remote.press(.playPause) }
        XCTAssertTrue(app.staticTexts["casebook-found"].waitForExistence(timeout: 5))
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
