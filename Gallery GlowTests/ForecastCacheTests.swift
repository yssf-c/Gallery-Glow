import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif
import Testing
@testable import Gallery_Glow

/// Every answer and both clocks are scripted. Nothing here waits or connects.
struct ForecastCacheTests {
    private static let noon = Date(timeIntervalSince1970: 1_798_372_800)

    // Each test awaits one reading at a time, so access is never concurrent.
    private final class Server: @unchecked Sendable {
        var moment = ForecastCache.Moment(date: noon, instant: .now)
        var requests: [URLRequest] = []
        var status = 200
        var headers: [String: String] = [:]
        var body = Data()
        var offline = false

        init(hours: Int = 48, from start: Date = noon) { publish(hours: hours, from: start) }

        /// Cloud cover counts the hours, so a reading reveals which hour it shows.
        func publish(hours: Int, from start: Date) {
            let entries = (0..<hours).map { hour in
                """
                {"time":"\(start.addingTimeInterval(Double(hour) * 3600).ISO8601Format())","data":{
                "instant":{"details":{"cloud_area_fraction":\(hour),"wind_speed":3}},
                "next_1_hours":{"details":{"precipitation_amount":0}}}}
                """
            }
            body = Data("{\"properties\":{\"timeseries\":[\(entries.joined(separator: ","))]}}".utf8)
        }

        func answer(_ request: URLRequest) throws -> (Data, URLResponse) {
            requests.append(request)
            guard !offline, let url = request.url,
                  let response = HTTPURLResponse(url: url, statusCode: status, httpVersion: nil, headerFields: headers)
            else { throw URLError(.notConnectedToInternet) }
            return (status == 304 ? Data() : body, response)
        }

        func wait(_ minutes: Double) {
            moment.date += minutes * 60
            moment.instant = moment.instant.advanced(by: .seconds(minutes * 60))
        }

        func minutes(until next: ContinuousClock.Instant?) -> Double? {
            next.map { moment.instant.duration(to: $0) / .seconds(60) }
        }
    }

    private func cache(_ server: Server) -> ForecastCache {
        ForecastCache(now: { server.moment }, load: { try server.answer($0) })
    }

    private func hour(_ reading: ForecastCache.Reading) -> Int? {
        reading.conditions.map { Int(($0.cloud * 100).rounded()) }
    }

    @Test func eachHourShowsOnTimeWithoutAnotherRequest() async {
        let server = Server()
        server.headers = ["Date": "Sun, 27 Dec 2026 12:50:00 GMT", "Expires": "Sun, 27 Dec 2026 13:30:00 GMT"]
        let cache = cache(server)
        server.wait(50)
        var reading = await cache.reading(latitude: 45.4215, longitude: -75.6972)
        #expect(hour(reading) == 0)
        #expect(server.minutes(until: reading.next) == 10)
        server.wait(10)
        reading = await cache.reading(latitude: 45.4215, longitude: -75.6972)
        #expect(hour(reading) == 1)
        #expect(server.minutes(until: reading.next) == 30)
        #expect(server.requests.count == 1)
        #expect(server.requests.first?.url?.query == "lat=45.4&lon=-75.7")
        #expect(reading.conditions?.latitude == 45.4 && reading.conditions?.longitude == -75.7)
    }

    @Test func unchangedForecastIsConfirmedNotDownloaded() async {
        let server = Server()
        server.headers = ["Last-Modified": "Sun, 27 Dec 2026 11:40:00 GMT"]
        let cache = cache(server)
        _ = await cache.reading(latitude: 1, longitude: 2)
        server.wait(30)
        server.status = 304
        server.headers = [:]
        for request in 2...3 {
            let reading = await cache.reading(latitude: 1, longitude: 2)
            #expect(reading.conditions != nil && reading.next != nil)
            #expect(server.requests.count == request)
            #expect(server.requests.last?.value(forHTTPHeaderField: "If-Modified-Since") == "Sun, 27 Dec 2026 11:40:00 GMT")
            server.wait(30)
        }
    }

    @Test func offlineForecastFollowsTheHourAndThenExpires() async {
        let server = Server(hours: 3)
        let cache = cache(server)
        _ = await cache.reading(latitude: 1, longitude: 2)
        server.offline = true
        server.wait(125)
        let last = await cache.reading(latitude: 1, longitude: 2)
        #expect(hour(last) == 2)
        #expect(last.next == nil)
        server.wait(3 * 24 * 60)
        #expect(await cache.reading(latitude: 1, longitude: 2) == .init())
        server.offline = false
        server.publish(hours: 3, from: server.moment.date)
        #expect(await cache.reading(latitude: 1, longitude: 2).next != nil)
    }

    @Test func correctingTheWallClockNeitherFreezesNorRepeatsRequests() async {
        for shift in [-86_400.0, -3, 3, 7200] {
            let server = Server(from: Self.noon.addingTimeInterval(-86_400))
            let cache = cache(server)
            _ = await cache.reading(latitude: 1, longitude: 2)
            server.moment.date += shift
            #expect(await cache.reading(latitude: 1, longitude: 2).conditions != nil)
            #expect(server.requests.count == 1)
            server.wait(30)
            _ = await cache.reading(latitude: 1, longitude: 2)
            #expect(server.requests.count == 2)
        }
    }

    @Test func expiryComesFromTheServersOwnClock() async {
        // This device runs a day fast or slow, or the server names a distant year.
        for (off, expires, minutes) in [(-86_400.0, "Sun, 27 Dec 2026 12:45:00 GMT", 45.0),
                                        (86_400, "Sun, 27 Dec 2026 12:45:00 GMT", 45),
                                        (0, "Sun, 27 Dec 2026 12:01:00 GMT", 30),
                                        (0, "Tue, 01 Jan 2099 00:00:00 GMT", 360),
                                        (0, "0", 30)] {
            let server = Server()
            server.moment.date += off
            server.headers = ["Date": "Sun, 27 Dec 2026 12:00:00 GMT", "Expires": expires]
            let cache = cache(server)
            _ = await cache.reading(latitude: 1, longitude: 2)
            server.wait(minutes - 0.1)
            _ = await cache.reading(latitude: 1, longitude: 2)
            #expect(server.requests.count == 1, "\(expires), \(off)")
            server.wait(0.1)
            _ = await cache.reading(latitude: 1, longitude: 2)
            #expect(server.requests.count == 2, "\(expires), \(off)")
        }
    }

    @Test func refusalsAndUnreadableAnswersAreNotRepeated() async {
        for (status, body) in [(429, Data()), (403, Data()), (200, Data("<html>".utf8))] {
            let server = Server()
            let cache = cache(server)
            let good = server.body
            _ = await cache.reading(latitude: 1, longitude: 2)
            server.wait(30)
            server.status = status
            server.body = body
            for _ in 0..<5 {
                let reading = await cache.reading(latitude: 1, longitude: 2)
                #expect(hour(reading) == 0 && reading.next == nil)
                server.wait(5)
            }
            #expect(server.requests.count == 2)
            server.wait(5)
            server.status = 200
            server.body = good
            let reading = await cache.reading(latitude: 1, longitude: 2)
            #expect(hour(reading) == 1 && reading.next != nil)
            #expect(server.requests.count == 3)
        }
    }

    @Test func serverFaultsAreLeftToTheRetryDelay() async {
        let server = Server()
        server.status = 503
        let cache = cache(server)
        #expect(await cache.reading(latitude: 1, longitude: 2) == .init())
        server.status = 200
        #expect(await cache.reading(latitude: 1, longitude: 2).next != nil)
        #expect(server.requests.count == 2)
    }

    @Test func anotherPlaceNeverShowsThePreviousForecast() async {
        let server = Server()
        let cache = cache(server)
        _ = await cache.reading(latitude: 1, longitude: 2)
        server.offline = true
        #expect(await cache.reading(latitude: 40, longitude: 2) == .init())
        #expect(server.requests.last?.value(forHTTPHeaderField: "If-Modified-Since") == nil)
        #expect(await cache.reading(latitude: 1.04, longitude: 2).next != nil)
    }

    @Test func forecastMayStartSlightlyAhead() async {
        for (ahead, usable) in [(5.0, true), (3600, true), (3601, false)] {
            let server = Server(from: Self.noon.addingTimeInterval(ahead))
            let reading = await cache(server).reading(latitude: 1, longitude: 2)
            #expect((reading.conditions != nil) == usable, "\(ahead) seconds ahead")
        }
    }

    @Test func gapsInDistantHoursKeepTheCurrentOne() async {
        let server = Server()
        server.body = Data("""
        {"properties":{"timeseries":[
        {"time":"\(Self.noon.ISO8601Format())","data":{"instant":{"details":{"cloud_area_fraction":50,"wind_speed":6}},
        "next_1_hours":{"details":{"precipitation_amount":1.5}}}},
        {"time":"\(Self.noon.addingTimeInterval(3600).ISO8601Format())","data":{"instant":{"details":{"wind_speed":6}},
        "next_1_hours":{"details":{}}}}]}}
        """.utf8)
        let cache = cache(server)
        let reading = await cache.reading(latitude: 1, longitude: 2)
        #expect(reading.conditions == ArtConditions(cloud: 0.5, rain: 0.5, wind: 0.5, latitude: 1, longitude: 2))
        server.wait(60)
        #expect(await cache.reading(latitude: 1, longitude: 2) == .init())
    }

    @Test func retriesSlowDownAndStartOverAfterStandby() {
        var retry = RetryDelay()
        var now = ContinuousClock.now
        for minutes in [1, 2, 5, 30, 30] {
            retry.fail(at: now)
            #expect(retry.next == now.advanced(by: .seconds(minutes * 60)))
            now = retry.next ?? now
        }
        now = now.advanced(by: .seconds(8 * 3600))
        retry.fail(at: now)
        #expect(retry.next == now.advanced(by: .seconds(60)))
    }
}
