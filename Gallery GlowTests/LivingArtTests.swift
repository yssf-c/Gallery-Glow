import Foundation
import Testing
import UIKit
@testable import Gallery_Glow

@MainActor
struct LivingArtTests {
    @Test func masksCoverEveryPainting() throws {
        let profiles = ArtRecipe.catalog
        #expect(Set(profiles.values.map(\.id)) == Set(1...21))
        for painting in PaintingData.shared.allPaintings {
            #expect(profiles[painting.imageName] != nil)
        }
        for profile in profiles.values {
            let url = try #require(profile.maskURL)
            let image = try #require(UIImage(contentsOfFile: url.path))
            #expect(image.size == CGSize(width: 1800, height: 1020))
        }
        #expect(ArtRenderer.available)
    }

    @Test func manualDayAndNight() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        for hour in [0, 6, 12, 18, 23] {
            let date = Date(timeIntervalSince1970: Double(hour * 3600))
            #expect(ArtConditions.clear.sunPhase(at: date, calendar: calendar) == Float(hour - 6) / 12)
        }
        #expect(ArtWeather.local.conditions(nil) == .clear)
        #expect(ArtWeather.rain.conditions(nil).rain == 1)
    }

    @Test func seasonalDaylightHandlesPolarNightAndMidnightSun() {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        let conditions = ArtConditions(cloud: 0, rain: 0, wind: 0, latitude: 85, longitude: 0)
        let summer = Date(timeIntervalSince1970: 171 * 86400)
        let winter = Date(timeIntervalSince1970: 355 * 86400)
        #expect(conditions.sunPhase(at: summer, calendar: calendar) == 0.5)
        #expect(conditions.sunPhase(at: winter, calendar: calendar) < 0)
    }

    @Test func localForecastIsBoundedAndExpires() throws {
        let json = """
        {"properties":{"timeseries":[{"time":"2026-01-01T00:00:00Z","data":{
        "instant":{"details":{"cloud_area_fraction":80,"wind_speed":20}},
        "next_1_hours":{"details":{"precipitation_amount":12}}}}]}}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let report = try decoder.decode(WeatherReport.self, from: Data(json.utf8))
        let time = try #require(report.properties.timeseries.first?.time)
        let conditions = try report.conditions(at: time)
        #expect(conditions == ArtConditions(cloud: 0.8, rain: 1, wind: 1))
        #expect(throws: URLError.self) { try report.conditions(at: time.addingTimeInterval(7201)) }
        #expect(throws: DecodingError.self) { try decoder.decode(WeatherReport.self, from: Data()) }
    }
}
