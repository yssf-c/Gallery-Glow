import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking // URLRequest and URLResponse in the Linux core tests.
#endif

/// The last MET Norway forecast, held only in memory. Its age follows the
/// continuous clock, so correcting the wall clock can neither keep a copy for
/// days nor ask again early. The wall clock only chooses the forecast hour.
actor ForecastCache {
    typealias Load = @Sendable (URLRequest) async throws -> (Data, URLResponse)

    nonisolated struct Moment: Sendable {
        var date = Date()
        var instant = ContinuousClock.now
    }

    nonisolated struct Reading: Equatable, Sendable {
        /// Nil when no downloaded forecast covers this hour.
        var conditions: ArtConditions?
        /// When to look again. Nil when the forecast could not be brought up to date.
        var next: ContinuousClock.Instant?
    }

    private struct Copy {
        let url: URL
        var report: WeatherReport?
        var modified: String?
        var until: ContinuousClock.Instant
        var refused = false
    }

    private static let hold: TimeInterval = 30 * 60
    private var copy: Copy?
    private let load: Load
    private let now: @Sendable () -> Moment

    init(now: @escaping @Sendable () -> Moment = { Moment() }, load: @escaping Load) {
        self.now = now
        self.load = load
    }

    func reading(latitude: Double, longitude: Double) async -> Reading {
        // The only position that ever leaves the Apple TV.
        let latitude = (latitude * 10).rounded() / 10
        let longitude = (longitude * 10).rounded() / 10
        guard let url = URL(string: "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=\(latitude)&lon=\(longitude)")
        else { return Reading() }
        let updated: Bool
        do { try await update(url); updated = true } catch { updated = false }

        guard let copy, copy.url == url, let report = copy.report else { return Reading() }
        let now = now()
        guard var conditions = try? report.conditions(at: now.date) else { return Reading() }
        conditions.latitude = latitude
        conditions.longitude = longitude
        guard updated else { return Reading(conditions: conditions) }
        let hour = report.nextHour(after: now.date).map {
            now.instant.advanced(by: .seconds($0.timeIntervalSince(now.date)))
        }
        return Reading(conditions: conditions, next: min(copy.until, hour ?? copy.until))
    }

    private func update(_ url: URL) async throws {
        let previous = copy?.url == url ? copy : nil
        if let previous, now().instant < previous.until {
            if previous.refused { throw URLError(.badServerResponse) }
            return
        }
        var request = URLRequest(url: url, timeoutInterval: 12)
        request.setValue("GalleryGlow/1.1 https://yssf-c.github.io/Gallery-Glow/support.html", forHTTPHeaderField: "User-Agent")
        request.setValue(previous?.modified, forHTTPHeaderField: "If-Modified-Since")
        let (data, response) = try await load(request)
        // A server fault may clear within a minute. Leave that to the caller's retries.
        guard let http = response as? HTTPURLResponse, http.statusCode < 500 else { throw URLError(.badServerResponse) }

        let received = now()
        var next = previous ?? Copy(url: url, until: received.instant)
        next.refused = false
        if http.statusCode != 304 || next.report == nil {
            let decoder = JSONDecoder()
            decoder.dateDecodingStrategy = .iso8601
            if (200..<300).contains(http.statusCode), let report = try? decoder.decode(WeatherReport.self, from: data) {
                next.report = report
                next.modified = nil
            } else {
                // Throttled, blocked or unreadable. Asking again within minutes
                // cannot help, whatever the viewer or the scene does meanwhile.
                next.refused = true
            }
        }
        if !next.refused { next.modified = http.value(forHTTPHeaderField: "Last-Modified") ?? next.modified }
        next.until = received.instant.advanced(by: .seconds(next.refused ? Self.hold : Self.lifetime(http, at: received.date)))
        copy = next
        if next.refused { throw URLError(.badServerResponse) }
    }

    private static func lifetime(_ http: HTTPURLResponse, at date: Date) -> TimeInterval {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
        func parse(_ header: String) -> Date? {
            http.value(forHTTPHeaderField: header).flatMap { formatter.date(from: $0) }
        }
        guard let expires = parse("Expires") else { return hold }
        // Compare the server's own dates. This device's clock may be wrong.
        return min(6 * 3600, max(hold, expires.timeIntervalSince(parse("Date") ?? date)))
    }
}

/// Waits 1, 2, 5, then 30 minutes. Keep it across painting and scene changes,
/// which would otherwise start again with an immediate request each time.
nonisolated struct RetryDelay: Equatable, Sendable {
    private var failures = 0
    private(set) var next: ContinuousClock.Instant?

    mutating func fail(at now: ContinuousClock.Instant = .now) {
        // Hours in standby say nothing about the network after waking.
        if let next, now > next.advanced(by: .seconds(1800)) { failures = 0 }
        next = now.advanced(by: .seconds([60, 120, 300, 1800][min(failures, 3)]))
        failures += 1
    }
}
