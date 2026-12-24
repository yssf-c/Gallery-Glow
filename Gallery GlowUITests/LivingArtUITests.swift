import XCTest

final class LivingArtUITests: XCTestCase {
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
        remote.press(.left)
        remote.press(.right)
        let weather = app.staticTexts["painting-weather"]
        XCTAssertTrue(weather.waitForExistence(timeout: 10))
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
}
