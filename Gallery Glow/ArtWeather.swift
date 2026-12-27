import Foundation
import CoreLocation
import Observation

extension ForecastCache {
    static let shared: ForecastCache = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil // ForecastCache already holds the only copy.
        configuration.timeoutIntervalForResource = 30
        let session = URLSession(configuration: configuration)
        return ForecastCache { try await session.data(for: $0) }
    }()
}

// Only an explicit Local selection starts one-shot location requests. They
// repeat, with growing delays, only until the first fix arrives.
@MainActor @Observable
final class LocalArtWeather: NSObject, @preconcurrency CLLocationManagerDelegate {
    private var manager: CLLocationManager?
    private(set) var conditions: ArtConditions?
    private(set) var status: String?
    private var coordinate: CLLocationCoordinate2D?
    private var retry = RetryDelay()
    private(set) var revision = 0
    nonisolated deinit {}

    // Permission alerts can make the scene inactive. Keep this manager alive
    // until Local is deselected, independently of the foreground fetch task.
    func selectLocal(_ enabled: Bool) {
        guard enabled else {
            manager?.delegate = nil
            manager = nil
            stop(status: nil)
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

    /// Finds the location once, then follows the forecast until cancelled. Run
    /// it only while the painting is live, and again whenever `revision` changes.
    /// Starting it again is cheap: a fresh forecast or a pending retry stays off
    /// the network.
    func refresh() async {
        let selection = revision
        var next = retry.next
        while true {
            if let next {
                do { try await Task.sleep(until: next, tolerance: .seconds(10), clock: .continuous) } catch { return }
            }
            guard !Task.isCancelled, revision == selection, let manager else { return }
            guard let coordinate else {
                guard manager.authorizationStatus == .authorizedWhenInUse else { return }
                // Assume failure until a fix arrives, so a lost reply is retried too.
                retry.fail()
                next = retry.next
                manager.requestLocation()
                continue
            }
            let reading = await ForecastCache.shared.reading(latitude: coordinate.latitude,
                                                             longitude: coordinate.longitude)
            guard !Task.isCancelled, revision == selection else { return }
            conditions = reading.conditions
            if reading.conditions == nil {
                status = "Weather unavailable · Showing clear skies"
            } else if reading.next == nil {
                status = "Using last forecast · MET Norway"
            } else {
                status = "Weather adapted from MET Norway · CC BY 4.0"
            }
            if reading.next == nil { retry.fail() } else { retry = RetryDelay() }
            next = reading.next ?? retry.next
        }
    }

    private func stop(status: String?) {
        coordinate = nil
        conditions = nil
        retry = RetryDelay()
        self.status = status
        revision += 1
    }

    func locationManagerDidChangeAuthorization(_ manager: CLLocationManager) {
        guard self.manager === manager else { return }
        switch manager.authorizationStatus {
        case .authorizedWhenInUse:
            guard coordinate == nil else { return }
            status = "Finding local weather…"
            revision += 1 // refresh() asks for the location.
        case .notDetermined where coordinate == nil: break
        default: stop(status: "Location unavailable · Showing clear skies")
        }
    }

    func locationManager(_ manager: CLLocationManager, didUpdateLocations locations: [CLLocation]) {
        // A fix can already be on its way when the viewer revokes permission.
        guard self.manager === manager, manager.authorizationStatus == .authorizedWhenInUse else { return }
        guard let location = locations.last, location.horizontalAccuracy >= 0 else { locationFailed(); return }
        coordinate = location.coordinate
        retry = RetryDelay()
        revision += 1
    }

    func locationManager(_ manager: CLLocationManager, didFailWithError error: Error) {
        if self.manager === manager { locationFailed() }
    }

    // refresh() is already waiting to ask again. An earlier fix stays valid.
    private func locationFailed() {
        if coordinate == nil { status = "Location unavailable · Showing clear skies" }
    }
}
