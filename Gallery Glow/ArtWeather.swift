import Foundation
import CoreLocation
import Observation

nonisolated struct ArtConditions: Equatable, Sendable {
    var cloud: Float
    var rain: Float
    var wind: Float
    var latitude: Double?
    var longitude: Double?

    static let clear = ArtConditions(cloud: 0, rain: 0, wind: 0.25)

    // 0 = sunrise, 0.5 = noon, 1 = sunset. Manual modes use device
    // civil time. Local mode approximates solar noon and seasonal day length.
    func sunPhase(at date: Date, calendar: Calendar = .current) -> Float {
        let clock = calendar.dateComponents([.hour, .minute, .second], from: date)
        let hour = Double(clock.hour ?? 0) + Double(clock.minute ?? 0) / 60 + Double(clock.second ?? 0) / 3600
        guard let latitude, let longitude else { return Float((hour - 6) / 12) }
        let day = Double(calendar.ordinality(of: .day, in: .year, for: date) ?? 1)
        let declination = 0.409 * sin(2 * .pi * (day - 81) / 365.25)
        let cosine = -tan(latitude * .pi / 180) * tan(declination)
        if cosine >= 1 { return -0.5 }
        if cosine <= -1 { return 0.5 }
        let length = max(0.1, 24 * acos(cosine) / .pi)
        let offset = Double(calendar.timeZone.secondsFromGMT(for: date)) / 3600
        let local = (hour - offset + longitude / 15 + 48).truncatingRemainder(dividingBy: 24)
        return Float(0.5 + (local - 12) / length)
    }
}

nonisolated struct WeatherReport: Decodable {
    struct Hour: Decodable {
        struct DataPoint: Decodable {
            struct Instant: Decodable {
                struct Details: Decodable {
                    let cloud_area_fraction: Float
                    let wind_speed: Float
                }
                let details: Details
            }
            struct Next: Decodable {
                struct Details: Decodable { let precipitation_amount: Float }
                let details: Details
            }
            let instant: Instant
            let next_1_hours: Next?
        }
        let time: Date
        let data: DataPoint
    }
    struct Forecast: Decodable { let timeseries: [Hour] }
    let properties: Forecast

    func conditions(at date: Date) throws -> ArtConditions {
        guard let hour = properties.timeseries.last(where: { $0.time <= date }),
              date.timeIntervalSince(hour.time) < 7200,
              let mm = hour.data.next_1_hours?.details.precipitation_amount,
              mm >= 0 else { throw URLError(.cannotParseResponse) }
        let instant = hour.data.instant.details
        return ArtConditions(cloud: min(1, max(0, instant.cloud_area_fraction / 100)),
                             rain: min(1, sqrt(mm / 6)), wind: min(1, max(0, instant.wind_speed / 12)))
    }
}

// Only an explicit Local selection starts a one-shot location request.
// Keep forecast responses in memory, including across painting changes.
private actor ForecastCache {
    static let shared = ForecastCache()
    private var cached: (url: URL, report: WeatherReport, until: Date, modified: String?)?
    private let session = URLSession(configuration: .ephemeral)

    func fetch(latitude: Double, longitude: Double, cachedOnly: Bool = false) async throws -> ArtConditions {
        let lat = (latitude * 10).rounded() / 10
        let lon = (longitude * 10).rounded() / 10
        guard let url = URL(string: "https://api.met.no/weatherapi/locationforecast/2.0/compact?lat=\(lat)&lon=\(lon)")
        else { throw URLError(.badURL) }
        let previous = cached?.url == url ? cached : nil
        if !cachedOnly && (previous?.until ?? .distantPast) <= Date() {
            var request = URLRequest(url: url, timeoutInterval: 12)
            request.setValue("GalleryGlow/1.1 https://yssf-c.github.io/Gallery-Glow/support.html", forHTTPHeaderField: "User-Agent")
            request.setValue(previous?.modified, forHTTPHeaderField: "If-Modified-Since")
            let (data, response) = try await session.data(for: request)
            try Task.checkCancellation()
            guard let http = response as? HTTPURLResponse else { throw URLError(.badServerResponse) }
            let report: WeatherReport
            if http.statusCode == 304, let previous {
                report = previous.report
            } else {
                guard (200..<300).contains(http.statusCode) else { throw URLError(.badServerResponse) }
                let decoder = JSONDecoder()
                decoder.dateDecodingStrategy = .iso8601
                report = try decoder.decode(WeatherReport.self, from: data)
            }
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.dateFormat = "EEE, dd MMM yyyy HH:mm:ss zzz"
            let expiry = http.value(forHTTPHeaderField: "Expires").flatMap { formatter.date(from: $0) }
            cached = (url, report, max(expiry ?? Date(), Date().addingTimeInterval(1800)),
                      http.value(forHTTPHeaderField: "Last-Modified") ?? previous?.modified)
        }
        guard let cached, cached.url == url else { throw URLError(.cancelled) }
        var conditions = try cached.report.conditions(at: Date())
        conditions.latitude = lat
        conditions.longitude = lon
        return conditions
    }
}

@MainActor @Observable
final class LocalArtWeather: NSObject, @preconcurrency CLLocationManagerDelegate {
    private var manager: CLLocationManager?
    private(set) var conditions: ArtConditions?
    private(set) var status: String?
    private var coordinate: CLLocationCoordinate2D?
    private(set) var revision = 0
    nonisolated deinit {}

    // Permission alerts can make the scene inactive. Keep this manager alive
    // until Local is deselected, independently of the foreground fetch task.
    func selectLocal(_ enabled: Bool) {
        guard enabled else {
            manager?.delegate = nil
            manager = nil
            coordinate = nil
            conditions = nil
            status = nil
            revision += 1
            return
        }
        guard manager == nil else { return }
        let location = CLLocationManager()
        location.desiredAccuracy = kCLLocationAccuracyThreeKilometers
        manager = location
        status = "Finding local weather…"
        location.delegate = self
        if location.authorizationStatus == .notDetermined {
            location.requestWhenInUseAuthorization()
        }
    }

    func refresh() async {
        guard let coordinate else { return }
        let selection = revision
        var failures = 0
        while !Task.isCancelled && revision == selection {
            do {
                let result = try await ForecastCache.shared.fetch(latitude: coordinate.latitude,
                                                                  longitude: coordinate.longitude)
                guard !Task.isCancelled, revision == selection else { return }
                conditions = result
                status = "Weather adapted from MET Norway · CC BY 4.0"
                failures = 0
            } catch {
                guard !Task.isCancelled else { return }
                let cached = try? await ForecastCache.shared.fetch(latitude: coordinate.latitude,
                                                                    longitude: coordinate.longitude,
                                                                    cachedOnly: true)
                guard !Task.isCancelled, revision == selection else { return }
                conditions = cached ?? conditions
                status = conditions == nil ? "Weather unavailable · Showing clear skies" : "Using last forecast · MET Norway"
                failures = min(4, failures + 1)
            }
            let minutes = [30, 1, 2, 5, 30][failures]
            do { try await Task.sleep(for: .seconds(minutes * 60)) } catch { return }
        }
    }

    private func unavailable() {
        coordinate = nil
        conditions = nil
        status = "Location unavailable · Showing clear skies"
        revision += 1
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard self.manager === manager else { return }
        switch manager.authorizationStatus {
        case .authorizedWhenInUse: manager.requestLocation()
        case .notDetermined: break
        default: unavailable()
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        guard self.manager === manager else { return }
        guard let location = locations.last, location.horizontalAccuracy >= 0 else { unavailable(); return }
        coordinate = location.coordinate
        revision += 1
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if self.manager === manager { unavailable() }
    }
}
