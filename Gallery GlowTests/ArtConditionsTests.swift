import Foundation
import Testing
@testable import Gallery_Glow

struct ArtConditionsTests {
    private let start = Date(timeIntervalSince1970: 12 * 3600)
    private var utc: Calendar {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0)!
        return calendar
    }

    @Test func interruptedWeatherStartsFromTheFrameOnScreen() {
        let cloud = ArtConditions(cloud: 0.8, rain: 0, wind: 0.55)
        let storm = ArtConditions(cloud: 1, rain: 1, wind: 0.85)
        var fade = WeatherTransition(.clear)
        fade.move(to: cloud, at: start)
        let press = start.addingTimeInterval(0.3)
        let displayed = fade.sample(at: press)
        #expect(abs(displayed.cloud - 0.192) < 0.0001)
        fade.move(to: storm, at: press)
        #expect(fade.sample(at: press) == displayed)
        let halfway = press.addingTimeInterval(WeatherTransition.duration / 2)
        #expect(abs(fade.sample(at: halfway).rain - 0.5) < 0.0001)
        let end = press.addingTimeInterval(WeatherTransition.duration)
        #expect(fade.sample(at: end) == WeatherFrame(storm, at: end))
        #expect(WeatherTransition(.clear).sample(at: end) == WeatherFrame(.clear, at: end))
    }

    @Test func localDaylightBlendsAndKeepsFollowingTheClock() {
        let local = ArtConditions(cloud: 0, rain: 0, wind: 0.5, latitude: 0, longitude: 45)
        var fade = WeatherTransition(.clear)
        fade.move(to: local, at: start, calendar: utc)
        #expect(fade.sample(at: start, calendar: utc).phase == 0.5)
        let middle = start.addingTimeInterval(WeatherTransition.duration / 2)
        #expect(fade.sample(at: middle, calendar: utc).phase == 0.625)
        let later = start.addingTimeInterval(3600)
        #expect(fade.sample(at: later, calendar: utc).phase == local.sunPhase(at: later, calendar: utc))
    }

    @Test func crossingMidnightNeverFlashesNoon() {
        let night = Date(timeIntervalSince1970: 23 * 3600)
        let local = ArtConditions(cloud: 0, rain: 0, wind: 0.5, latitude: 0, longitude: 30)
        var fade = WeatherTransition(.clear)
        fade.move(to: local, at: night, calendar: utc)
        for i in 0...50 {
            let phase = fade.sample(at: night.addingTimeInterval(Double(i) * 0.03), calendar: utc).phase
            #expect(phase < -0.25 || phase > 1.25)
        }
    }

    @Test func shortSummerNightsStayDarkInBothDirections() throws {
        for (latitude, longitude, offset, hour, minute) in [
            (48.9, 2.35, 2, 1, 30), (51.5, -0.1, 1, 0, 30),
            (45.5, -73.6, -4, 0, 15), (55.7, 12.6, 0, 23, 20)
        ] {
            var calendar = utc
            calendar.timeZone = try #require(TimeZone(secondsFromGMT: offset * 3600))
            let date = try #require(calendar.date(from: DateComponents(year: 2026, month: 6, day: 21,
                                                                       hour: hour, minute: minute)))
            let local = ArtConditions(cloud: 1, rain: 1, wind: 1, latitude: latitude, longitude: longitude)
            for (from, to) in [(ArtConditions.clear, local), (local, ArtConditions.clear)] {
                var fade = WeatherTransition(from)
                fade.move(to: to, at: date, calendar: calendar)
                #expect(fade.sample(at: date, calendar: calendar) == WeatherFrame(from, at: date, calendar: calendar))
                for i in 0...50 {
                    let frame = fade.sample(at: date.addingTimeInterval(Double(i) / 40), calendar: calendar)
                    #expect(frame.phase < -0.175 || frame.phase > 1.175)
                }
            }
            var alternate = Calendar(identifier: .hebrew)
            alternate.timeZone = calendar.timeZone
            #expect(local.sunPhase(at: date, calendar: alternate) == local.sunPhase(at: date, calendar: calendar))
        }
    }
}
