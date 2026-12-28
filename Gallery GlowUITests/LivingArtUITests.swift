import XCTest

final class LivingArtUITests: XCTestCase {
    @MainActor
    func testExhibitionPlaysAndStepsWithTheRemote() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["GALLERY_GLOW_STORE_FIXTURE"] = "owned"
        app.launch()
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 15))
        app.open(URL(string: "galleryglow://exhibition/evening")!)
        let remote = XCUIRemote.shared
        let title = app.staticTexts["exhibition-title"]
        XCTAssertTrue(title.waitForExistence(timeout: 10))
        XCTAssertEqual(title.label, "Landscape with Herdsmen")
        remote.press(.playPause)
        XCTAssertTrue(app.staticTexts["Play/Pause to resume"].waitForExistence(timeout: 5))
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["Select for full painting"].waitForExistence(timeout: 5))
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["Select for a closer look"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Play/Pause to resume"].exists)
        remote.press(.left)
        let last = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label == 'Nighthawks'"), object: title)
        XCTAssertEqual(XCTWaiter.wait(for: [last], timeout: 5), .completed)
        remote.press(.right)
        remote.press(.down)
        XCTAssertTrue(app.staticTexts["↓  5 minutes"].waitForExistence(timeout: 5))
        remote.press(.up)
        XCTAssertTrue(title.waitForNonExistence(timeout: 5))
        // A close look has its own short note, even with tour notes off.
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["exhibition-note"].waitForExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Back to full painting"].exists)
        remote.press(.menu)
        XCTAssertTrue(app.staticTexts["Select for a closer look"].waitForExistence(timeout: 5))
        XCTAssertTrue(title.waitForNonExistence(timeout: 5))
        XCTAssertTrue(app.staticTexts["Play/Pause to resume"].exists)
        remote.press(.up)
        XCTAssertTrue(title.waitForExistence(timeout: 5))
        XCTAssertEqual(title.label, "Landscape with Herdsmen")
        remote.press(.menu)
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 10))
    }

    @MainActor
    func testCompareModesAndKeepInfoAndBack() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["GALLERY_GLOW_STORE_FIXTURE"] = "owned"
        app.launch()
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 15))
        app.open(URL(string: "galleryglow://painting/Church%2FHeart_of_the_Andes")!)
        let remote = XCUIRemote.shared
        XCTAssertTrue(app.staticTexts["Play/Pause for artwork info · Back to gallery"].waitForExistence(timeout: 10))
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["painting-detail"].waitForExistence(timeout: 5))
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["painting-detail"].waitForNonExistence(timeout: 5))
        remote.press(.left)
        remote.press(.right)
        let weather = app.staticTexts["painting-weather"]
        XCTAssertTrue(weather.waitForExistence(timeout: 10))
        remote.press(.select)
        XCTAssertTrue(app.staticTexts["painting-detail"].waitForExistence(timeout: 5))
        remote.press(.down)
        remote.press(.menu)
        XCTAssertTrue(weather.waitForExistence(timeout: 5))
        XCTAssertTrue(weather.label.contains("Clear"))
        remote.press(.down)
        let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS 'Overcast'"), object: weather)
        XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: 5), .completed)
        remote.press(.playPause)
        XCTAssertTrue(app.staticTexts["painting-info-title"].waitForExistence(timeout: 5))
        let capture = XCTAttachment(screenshot: app.screenshot())
        capture.lifetime = .keepAlways
        add(capture)
        remote.press(.left)
        XCTAssertTrue(weather.waitForNonExistence(timeout: 5))
        remote.press(.menu)
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 10))
    }
    @MainActor
    func testLocationAlertReturnsTheRemoteToThePainting() {
        continueAfterFailure = false
        let app = XCUIApplication()
        app.launchEnvironment["GALLERY_GLOW_STORE_FIXTURE"] = "owned"
        app.launch()
        XCTAssertTrue(app.buttons["painting-of-the-day"].waitForExistence(timeout: 15))
        app.open(URL(string: "galleryglow://painting/Church%2FHeart_of_the_Andes")!)
        let remote = XCUIRemote.shared
        XCTAssertTrue(app.staticTexts["Play/Pause for artwork info · Back to gallery"].waitForExistence(timeout: 10))
        remote.press(.right)
        let weather = app.staticTexts["painting-weather"]
        XCTAssertTrue(weather.waitForExistence(timeout: 10))
        attach(app, "live-clear")
        for _ in 0..<3 { remote.press(.down) }

        let alert = app.alerts["Use local weather?"]
        XCTAssertTrue(alert.waitForExistence(timeout: 5))
        attach(app, "location-alert")
        remote.press(.down)
        // tvOS exposes each alert button twice, one inside the other.
        let clear = alert.buttons.matching(NSPredicate(format: "label == 'Use Clear Skies' AND hasFocus == true"))
        XCTAssertTrue(clear.firstMatch.waitForExistence(timeout: 5), "The remote should reach Use Clear Skies")
        remote.press(.select)
        XCTAssertTrue(alert.waitForNonExistence(timeout: 5))
        let cleared = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label CONTAINS 'Clear'"), object: weather)
        XCTAssertEqual(XCTWaiter.wait(for: [cleared], timeout: 5), .completed)

        remote.press(.playPause)
        XCTAssertTrue(app.staticTexts["painting-info-title"].waitForExistence(timeout: 5))
        remote.press(.playPause)
        remote.press(.left)
        XCTAssertTrue(weather.waitForNonExistence(timeout: 5))
        attach(app, "original")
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
