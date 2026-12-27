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

    @Test func overlaysPauseMotionEvenAfterADayAndRepeatedNotifications() {
        var clock = PaintingClock(startingAt: 30)
        clock.setActive(false, at: 35)
        clock.setActive(false, at: 39)
        #expect(clock.elapsed(at: 100) == 5)
        clock.setActive(true, at: 86_435)
        clock.setActive(true, at: 86_436)
        #expect(clock.elapsed(at: 86_437) == 7)
        clock.setActive(false, at: 86_439)
        #expect(clock.elapsed(at: 100_100) == 9)
    }

    @Test func shiftingWallTimeDoesNotFreezeOrFinishAWeatherFade() {
        let storm = ArtConditions(cloud: 1, rain: 1, wind: 1)
        var fade = WeatherTransition(.clear)
        fade.move(to: storm, at: start, time: 15)
        for hour in [-12, -1, 0, 1, 12] {
            let date = start.addingTimeInterval(Double(hour * 3600))
            let frame = fade.sample(at: date, time: 15 + WeatherTransition.duration / 2, calendar: utc)
            #expect(frame.rain == 0.5)
            #expect(fade.sample(at: date, time: 17, calendar: utc) == WeatherFrame(storm, at: date, calendar: utc))
        }
    }

    @Test func interruptedWeatherStartsFromTheFrameOnScreen() {
        let cloud = ArtConditions(cloud: 0.8, rain: 0, wind: 0.55)
        let storm = ArtConditions(cloud: 1, rain: 1, wind: 0.85)
        var fade = WeatherTransition(.clear)
        fade.move(to: cloud, at: start, time: 0)
        let press = start.addingTimeInterval(0.3)
        let displayed = fade.sample(at: press, time: 0.3)
        #expect(abs(displayed.cloud - 0.192) < 0.0001)
        fade.move(to: storm, at: press, time: 0.3)
        #expect(fade.sample(at: press, time: 0.3) == displayed)
        let halfway = press.addingTimeInterval(WeatherTransition.duration / 2)
        #expect(abs(fade.sample(at: halfway, time: 0.3 + WeatherTransition.duration / 2).rain - 0.5) < 0.0001)
        let end = press.addingTimeInterval(WeatherTransition.duration)
        #expect(fade.sample(at: end, time: 0.3 + WeatherTransition.duration) == WeatherFrame(storm, at: end))
        #expect(WeatherTransition(.clear).sample(at: end, time: 0.3 + WeatherTransition.duration) == WeatherFrame(.clear, at: end))
    }

    @Test func localDaylightBlendsAndKeepsFollowingTheClock() {
        let local = ArtConditions(cloud: 0, rain: 0, wind: 0.5, latitude: 0, longitude: 45)
        var fade = WeatherTransition(.clear)
        fade.move(to: local, at: start, time: 0, calendar: utc)
        #expect(fade.sample(at: start, time: 0, calendar: utc).phase == 0.5)
        let middle = start.addingTimeInterval(WeatherTransition.duration / 2)
        #expect(fade.sample(at: middle, time: WeatherTransition.duration / 2, calendar: utc).phase == 0.625)
        let later = start.addingTimeInterval(3600)
        #expect(fade.sample(at: later, time: 3600, calendar: utc).phase == local.sunPhase(at: later, calendar: utc))
    }

    @Test func crossingMidnightNeverFlashesNoon() {
        let night = Date(timeIntervalSince1970: 23 * 3600)
        let local = ArtConditions(cloud: 0, rain: 0, wind: 0.5, latitude: 0, longitude: 30)
        var fade = WeatherTransition(.clear)
        fade.move(to: local, at: night, time: 0, calendar: utc)
        for i in 0...50 {
            let phase = fade.sample(at: night.addingTimeInterval(Double(i) * 0.03), time: Double(i) * 0.03, calendar: utc).phase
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
                fade.move(to: to, at: date, time: 0, calendar: calendar)
                #expect(fade.sample(at: date, time: 0, calendar: calendar) == WeatherFrame(from, at: date, calendar: calendar))
                for i in 0...50 {
                    let frame = fade.sample(at: date.addingTimeInterval(Double(i) / 40), time: Double(i) / 40, calendar: calendar)
                    #expect(frame.phase < -0.175 || frame.phase > 1.175)
                }
            }
            var alternate = Calendar(identifier: .hebrew)
            alternate.timeZone = calendar.timeZone
            #expect(local.sunPhase(at: date, calendar: alternate) == local.sunPhase(at: date, calendar: calendar))
        }
    }
}
