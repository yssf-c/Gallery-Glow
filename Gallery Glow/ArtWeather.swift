import Foundation
import CoreLocation
import Observation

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
